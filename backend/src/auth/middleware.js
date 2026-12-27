import { forbidden, unauthorized } from "../lib/errors.js";
import { isVisitOver } from "./guests.js";
import { principalsForEmail } from "./principals.js";
import { readSessionToken } from "./session.js";
import { deleteAccount, findUserById, toPublicUser } from "./users.js";

const SESSION_OVER = "Your session has ended. Sign in again.";
const VISIT_OVER = "Your visit as a guest is over, and your files are deleted.";
const BEARER = /^Bearer +(\S+)$/i;

// These identify nobody, so an old token must not stop someone signing in again.
const isPublicPath = (path) => path === "/config" || path.startsWith("/auth/");

/**
 * Sets `req.user` (the contract's `User`, or null when signed out) and
 * `req.principals`. Both are read from the database on every request, so a
 * removed grant, membership or account counts from the next request on.
 * `req.sessionId` says which sign-in this is and never decides access.
 */
export function attachUser(ctx) {
  return async (req, res, next) => {
    req.user = null;
    req.principals = [];
    req.sessionId = null;
    res.set("Cache-Control", "no-store"); // answers depend on who asks

    const header = req.get("authorization");
    if (!header || isPublicPath(req.path)) return next();

    const { row, sessionId } = await signedIn(ctx, header);
    req.sessionId = sessionId;
    req.user = toPublicUser(ctx.config, row);
    req.principals = await principalsForEmail(ctx, row.email);
    next();
  };
}

async function signedIn(ctx, header) {
  const token = BEARER.exec(header)?.[1];
  const session = token ? await readSessionToken(ctx, token) : null;
  const row = session ? await findUserById(ctx, session.userId) : null;
  if (!row) throw unauthorized(SESSION_OVER);
  if (row.persona_key && !ctx.config.demoMode) throw unauthorized("The demo is switched off. Sign in with Google instead.");
  if (isVisitOver(ctx, row)) {
    await deleteAccount(ctx, row); // so that the message is true
    throw unauthorized(VISIT_OVER);
  }
  return { row, sessionId: session.sessionId };
}

export function requireUser(req, _res, next) {
  if (!req.user) throw unauthorized();
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) throw unauthorized();
  if (!req.principals.includes("admin")) throw forbidden("Only an admin can do that.");
  next();
}

/** Anyone but a demo persona: those are shared, so they are read-only. */
export function requireWriter(req, _res, next) {
  if (!req.user) throw unauthorized();
  if (req.user.isDemo) throw forbidden("Demo accounts are read-only. Sign in with Google to add your own files.");
  next();
}
