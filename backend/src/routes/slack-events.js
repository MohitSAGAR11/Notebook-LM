import { Router } from "express";
import { readSlackEvent } from "../connectors/slack/events.js";
import { verifySlackSignature } from "../connectors/slack/signature.js";
import { addJob, drainJobs } from "../jobs/drainJobs.js";
import { badRequest, unauthorized, unavailable } from "../lib/errors.js";

/**
 * Slack's Events API endpoint. Slack waits three seconds and sends an event
 * again when it gets no 2xx, so this only checks, stores and answers; the work
 * happens afterwards. Mounted behind express.raw() in src/app.js.
 */
export function slackEventRoutes(ctx) {
  const router = Router();

  router.post("/", async (req, res) => {
    const body = readSigned(ctx, req);
    if (body.type === "url_verification") return res.type("text/plain").send(String(body.challenge ?? ""));
    if (body.type === "app_rate_limited") {
      console.warn("[slack] events are being dropped by Slack's rate limit; the next sync catches up.");
    }

    const event = readSlackEvent(body);
    if (!event) return res.sendStatus(200);
    // Stored before the 200: if this fails, Slack gets an error and tries again.
    const { isNew } = await addJob(ctx, { kind: "slack_event", dedupeKey: event.eventId, payload: event.payload });
    res.sendStatus(200);
    if (isNew) setImmediate(() => drainInBackground(ctx));
  });

  return router;
}

/** Nothing in the body is trusted, or even parsed, before the signature holds. */
function readSigned(ctx, req) {
  const { signingSecret } = ctx.config.slack;
  if (!signingSecret) throw unavailable("Slack events aren't set up on this server.");
  const isGenuine = verifySlackSignature({
    signingSecret,
    timestamp: req.get("x-slack-request-timestamp"),
    signature: req.get("x-slack-signature"),
    rawBody: req.body,
    now: ctx.now(),
  });
  if (!isGenuine) throw unauthorized("This request isn't signed by Slack.");
  return parseBody(req.body);
}

function parseBody(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch (err) {
    throw badRequest("The request body isn't valid JSON.", { cause: err });
  }
  if (body === null || typeof body !== "object") throw badRequest("The request body isn't a Slack event.");
  return body;
}

function drainInBackground(ctx) {
  // The job is already stored: a failure here is retried by its timer or at the next start.
  drainJobs(ctx).catch((err) => console.error(`[jobs] couldn't run: ${err.message}`));
}
