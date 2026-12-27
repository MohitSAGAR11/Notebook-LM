import { rateLimit } from "express-rate-limit";
import { HttpError } from "../lib/errors.js";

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
