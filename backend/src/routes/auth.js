import { Router } from "express";
import { z } from "zod";
import { createGuest, GUEST_HOURS } from "../auth/guests.js";
import { requireUser } from "../auth/middleware.js";
import { rateLimited } from "../auth/rateLimit.js";
import { createSessionToken } from "../auth/session.js";
import { deleteAccount, findPersona, listPersonas, signInWithGoogle, toPublicUser } from "../auth/users.js";
import {
  GUEST_LIMITS,
  pagesFor,
  UPLOAD_EXTENSIONS,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_CHARACTERS,
  UPLOAD_MAX_PASSAGES,
} from "../documents/limits.js";
import { forbidden, notFound, parseInput } from "../lib/errors.js";

const MAX_CREDENTIAL_LENGTH = 8192; // Google's ID tokens are about 1.2 kB
const MAX_PERSONA_LENGTH = 40;
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
const GOOGLE_SIGN_INS = 30;
const DEMO_SIGN_INS = 120; // "View as" signs in again on every switch
const GUEST_WINDOW_MS = 60 * 60 * 1000;
const GUEST_VISITS = 20; // a classroom can share one address
const TOO_MANY = "Too many sign-in attempts. Wait a few minutes and try again.";

const TOO_MANY_GUESTS = "Too many visits were started from your network. Try again in an hour.";

const GoogleBody = z.object({ credential: z.string().min(1).max(MAX_CREDENTIAL_LENGTH) });
const DemoBody = z.object({ persona: z.string().min(1).max(MAX_PERSONA_LENGTH) });

export function authRoutes(ctx) {
  const { config } = ctx;
  const router = Router();
  const signInLimit = (limit) => rateLimited({ windowMs: SIGN_IN_WINDOW_MS, limit, message: TOO_MANY });

  // Works without a database, so the page can explain what is missing.
  router.get("/config", (_req, res) => {
    res.json({
      demoMode: config.demoMode,
      googleClientId: config.googleClientId ?? null, // public by design: the sign-in button needs it
      googlePicker: config.googlePicker, // public by design: the browser opens the file window with it
      guest: config.guestMode
        ? { hours: GUEST_HOURS, maxFiles: GUEST_LIMITS.files, maxPages: pagesFor(GUEST_LIMITS.passages) }
        : null,
      llmConfigured: ctx.llm.isConfigured(),
      upload: {
        maxBytes: UPLOAD_MAX_BYTES,
        extensions: UPLOAD_EXTENSIONS,
        maxPages: pagesFor(UPLOAD_MAX_PASSAGES),
        maxCharacters: UPLOAD_MAX_CHARACTERS,
      },
    });
  });

  router.get("/auth/personas", async (_req, res) => {
    res.json({ personas: await listPersonas(ctx) });
  });

  router.post("/auth/google", signInLimit(GOOGLE_SIGN_INS), async (req, res) => {
    const { credential } = parseInput(GoogleBody, req.body);
    const user = await signInWithGoogle(ctx, await ctx.google.verifyIdToken(credential));
    await sendSession(res, user);
  });

  router.post("/auth/demo", signInLimit(DEMO_SIGN_INS), async (req, res) => {
    const { persona } = parseInput(DemoBody, req.body);
    const user = await findPersona(ctx, persona);
    if (!user) throw notFound(config.demoMode ? "There's no demo person by that name." : "The demo is switched off.");
    await sendSession(res, user);
  });

  const guestLimit = rateLimited({ windowMs: GUEST_WINDOW_MS, limit: GUEST_VISITS, message: TOO_MANY_GUESTS });
  router.post("/auth/guest", guestLimit, async (_req, res) => {
    if (!config.guestMode) throw notFound("Trying it without an account is switched off here.");
    await sendSession(res, await createGuest(ctx), { hours: GUEST_HOURS });
  });

  router.get("/me", requireUser, (req, res) => res.json({ user: req.user }));

  router.delete("/me", requireUser, async (req, res) => {
    if (req.user.isDemo) throw forbidden("Demo people can't be deleted: every visitor shares them.");
    await deleteAccount(ctx, req.user);
    res.status(204).end();
  });

  async function sendSession(res, user, options) {
    res.json({ token: await createSessionToken(ctx, user.id, options), user: toPublicUser(config, user) });
  }

  return router;
}
