import { Router } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { approveReply, editDraft, listActions, proposeReply, rejectReply } from "../actions/slackReply.js";
import { requireUser } from "../auth/middleware.js";
import { rateLimited } from "../auth/rateLimit.js";
import { notFound, parseInput } from "../lib/errors.js";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_DRAFTS = 10; // each one uses the free language model quota
const MAX_CHANGES = 60;
const MAX_TEXT = 10_000; // the real limit, counted after escaping, is in src/actions/draft.js

const SlackId = z.string().min(1).max(100).regex(/^[\w.-]+$/, "isn't a valid id");
const ProposeBody = z.object({ sourceId: z.uuid(), channelId: SlackId, threadTs: SlackId });
const EditBody = z.object({ draft: z.string().max(MAX_TEXT) });
const ApproveBody = z.object({ text: z.string().max(MAX_TEXT) });

/** A demo visitor is an address, whichever person they view as: switching must not give them a fresh allowance. */
const visitorKey = (req) => (req.user.isDemo ? `demo:${ipKeyGenerator(req.ip)}` : `user:${req.user.id}`);

export function actionRoutes(ctx) {
  const router = Router();
  const limited = (limit, message) => rateLimited({ windowMs: WINDOW_MS, limit, message, keyGenerator: visitorKey });
  const draftLimit = limited(MAX_DRAFTS, "That's a lot of drafts at once. Wait a few minutes and try again.");
  const changeLimit = limited(MAX_CHANGES, "Too many changes at once. Wait a few minutes and try again.");
  const who = (req) => ({ user: req.user, principals: req.principals, sessionId: req.sessionId });
  const which = (req) => ({ ...who(req), actionId: actionId(req) });

  router.get("/actions", requireUser, async (req, res) => {
    res.json(await listActions(ctx, who(req)));
  });

  router.post("/actions/slack-reply", requireUser, draftLimit, async (req, res) => {
    const thread = parseInput(ProposeBody, req.body);
    res.json({ action: await proposeReply(ctx, { ...who(req), ...thread }) });
  });

  router.patch("/actions/:id", requireUser, changeLimit, async (req, res) => {
    const { draft } = parseInput(EditBody, req.body);
    res.json({ action: await editDraft(ctx, { ...which(req), draft }) });
  });

  router.post("/actions/:id/approve", requireUser, changeLimit, async (req, res) => {
    const { text } = parseInput(ApproveBody, req.body);
    res.json({ action: await approveReply(ctx, { ...which(req), text }) });
  });

  router.post("/actions/:id/reject", requireUser, changeLimit, async (req, res) => {
    res.json({ action: await rejectReply(ctx, which(req)) });
  });

  return router;
}

function actionId(req) {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound("That draft isn't available any more.");
  return id.data;
}
