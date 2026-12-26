import { forbidden, unauthorized } from "../lib/errors.js";
import { principalsForEmail } from "./principals.js";
import { readSessionToken } from "./session.js";
import { findUserById, toPublicUser } from "./users.js";

const SESSION_OVER = "Your session has ended. Sign in again.";
const BEARER = /^Bearer +(\S+)$/i;

// These identify nobody, so an old token must not stop someone signing in again.
const isPublicPath = (path) => path === "/config" || path.startsWith("/auth/");

/**
 * Sets `req.user` (the contract's `User`, or null when signed out) and
 * `req.principals`. Both are read from the database on every request, so a
 * removed grant, membership or account counts from the next request on.
 */
export function attachUser(ctx) {
  return async (req, res, next) => {
    req.user = null;
    req.principals = [];
    res.set("Cache-Control", "no-store"); // answers depend on who asks

    const header = req.get("authorization");
    if (!header || isPublicPath(req.path)) return next();

    const row = await userForHeader(ctx, header);
    req.user = toPublicUser(ctx.config, row);
    req.principals = await principalsForEmail(ctx, row.email);
    next();
  };
}

async function userForHeader(ctx, header) {
  const token = BEARER.exec(header)?.[1];
  const userId = token ? await readSessionToken(ctx, token) : null;
  const row = userId ? await findUserById(ctx, userId) : null;
  if (!row) throw unauthorized(SESSION_OVER);
  if (row.persona_key && !ctx.config.demoMode) throw unauthorized("The demo is switched off. Sign in with Google instead.");
  return row;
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

/** Signed in with a real account: demo personas are read-only. */
export function requireWriter(req, _res, next) {
  if (!req.user) throw unauthorized();
  if (req.user.isDemo) throw forbidden("Demo accounts are read-only. Sign in with Google to add your own files.");
  next();
}
