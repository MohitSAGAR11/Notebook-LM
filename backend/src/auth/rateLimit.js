import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { HttpError } from "../lib/errors.js";

export const ipOf = (req) => ipKeyGenerator(req.ip);

/**
 * Who to count. Demo personas are shared, and a guest visit costs nothing to
 * start, so those people are counted by address: switching or starting again
 * must not give them a fresh allowance. Neither must deleting an account and
 * signing in again, so accounts are counted by email and not by their new id.
 */
export const personKey = (req) => (req.user.isDemo || req.user.isGuest ? `visitor:${ipOf(req)}` : `user:${req.user.email}`);

/**
 * A limiter that answers in the app's own error shape. Counts live in memory,
 * which is right for one server; more than one would need a shared store.
 * @param {{ windowMs: number, limit: number, message: string,
 *           keyGenerator?: (req: import("express").Request) => string }} options default key: the caller's IP
 */
export const rateLimited = ({ message, ...options }) =>
  rateLimit({
    ...options,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, message, { code: "rate_limited" })),
  });
