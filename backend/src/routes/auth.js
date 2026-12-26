import { Router } from "express";
import { z } from "zod";
import { requireUser } from "../auth/middleware.js";
import { rateLimited } from "../auth/rateLimit.js";
import { createSessionToken } from "../auth/session.js";
import { findPersona, listPersonas, signInWithGoogle, toPublicUser } from "../auth/users.js";
import { UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES } from "../documents/limits.js";
import { notFound, parseInput } from "../lib/errors.js";

const MAX_CREDENTIAL_LENGTH = 8192; // Google's ID tokens are about 1.2 kB
const MAX_PERSONA_LENGTH = 40;
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
const GOOGLE_SIGN_INS = 30;
const DEMO_SIGN_INS = 120; // "View as" signs in again on every switch
const TOO_MANY = "Too many sign-in attempts. Wait a few minutes and try again.";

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
      llmConfigured: ctx.llm.isConfigured(),
      upload: { maxBytes: UPLOAD_MAX_BYTES, extensions: UPLOAD_EXTENSIONS },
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

  router.get("/me", requireUser, (req, res) => res.json({ user: req.user }));

  async function sendSession(res, user) {
    res.json({ token: await createSessionToken(ctx, user.id), user: toPublicUser(config, user) });
  }

  return router;
}
