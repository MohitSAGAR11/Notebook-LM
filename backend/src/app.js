import cors from "cors";
import express from "express";
import helmet from "helmet";
import multer from "multer";
import { HttpError, notFound } from "./lib/errors.js";
import { attachUser } from "./auth/middleware.js";
import { authRoutes } from "./routes/auth.js";
import { chatRoutes } from "./routes/chat.js";
import { documentRoutes } from "./routes/documents.js";
import { sourceRoutes } from "./routes/sources.js";
import { slackEventRoutes } from "./routes/slack-events.js";
import { actionRoutes } from "./routes/actions.js";
import { conflictRoutes } from "./routes/conflicts.js";
import { qualityRoutes } from "./routes/quality.js";

const JSON_LIMIT = "200kb";

/**
 * Build the HTTP app from its dependencies (see docs/ARCHITECTURE.md, "ctx").
 * Tests pass fakes; src/index.js passes the real ones.
 */
export function createApp(ctx) {
  const app = express();
  // Rate limits need the visitor's own address. Too few, and all visitors share
  // one allowance; too many, and they can make an address up.
  app.set("trust proxy", ctx.config.trustedProxies);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: ctx.config.allowedOrigins, maxAge: 86_400 }));

  // The keep-alive ping hits this, so it must never wake the database.
  app.get("/api/health", (_req, res) => res.json({ status: "ok", version: "2" }));

  // Slack signs the raw bytes, so this route must see them before JSON parsing.
  app.use("/api/slack/events", express.raw({ type: "*/*", limit: "1mb" }), slackEventRoutes(ctx));

  app.use(express.json({ limit: JSON_LIMIT }));
  app.use("/api", attachUser(ctx));
  app.use("/api", authRoutes(ctx));
  app.use("/api", chatRoutes(ctx));
  app.use("/api", documentRoutes(ctx));
  app.use("/api", sourceRoutes(ctx));
  app.use("/api", actionRoutes(ctx));
  app.use("/api", conflictRoutes(ctx));
  app.use("/api", qualityRoutes(ctx));
  app.use("/api", () => {
    throw notFound("There's nothing at this address.");
  });
  app.use(errorHandler);
  return app;
}

function toHttpError(err) {
  if (err instanceof HttpError) return err;
  if (err instanceof multer.MulterError) return new HttpError(400, uploadMessage(err));
  if (err.type === "entity.too.large") return new HttpError(413, "That request is too large.");
  if (err.type === "entity.parse.failed") return new HttpError(400, "The request body isn't valid JSON.");
  return null;
}

const uploadMessage = (err) =>
  err.code === "LIMIT_FILE_SIZE" ? "That file is over the size limit." : "The upload couldn't be read.";

/** The stack and code only: a database error also carries `detail`, which can quote stored rows. */
const describe = (err) => [err.code, err.stack ?? err.message ?? String(err), err.cause?.message].filter(Boolean).join(" | ");

// Express recognises error handlers by their four parameters.
function errorHandler(err, req, res, _next) {
  const known = toHttpError(err);
  if (!known || known.status >= 500) console.error(`[http] ${req.method} ${req.path} ${describe(err)}`);
  if (res.headersSent) return res.end();
  res
    .status(known?.status ?? 500)
    .json({ error: known?.message ?? "Something went wrong on the server. Try again in a moment.", code: known?.code });
}
