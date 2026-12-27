import { ipKeyGenerator } from "express-rate-limit";
import { Router } from "express";
import { z } from "zod";
import { answerQuestion } from "../answer/answerQuestion.js";
import { requireUser } from "../auth/middleware.js";
import { rateLimited } from "../auth/rateLimit.js";
import { suggestionsFor } from "../demo/suggestions.js";
import { parseInput } from "../lib/errors.js";

const MAX_QUESTION_CHARS = 2000;
const MAX_HISTORY_ITEMS = 6; // three questions with their answers
const MAX_HISTORY_CHARS = 4000;

const WINDOW_MS = 60 * 60 * 1000;
const LIMIT_PER_IP = 120; // several colleagues can share one address
const LIMIT_PER_USER = 60;
const LIMIT_PER_DEMO_VISITOR = 30;
const TOO_MANY = "You've asked a lot of questions in the past hour. Try again a little later.";

const withoutNulls = (text) => text.replaceAll("\u0000", ""); // Postgres can't store them

const ChatSchema = z.object({
  question: z
    .string("Type a question first.")
    .transform((text) => withoutNulls(text).trim())
    .pipe(
      z
        .string()
        .min(1, "Type a question first.")
        .max(MAX_QUESTION_CHARS, `Keep the question under ${MAX_QUESTION_CHARS} characters.`),
    ),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]), // "system" would let a client rewrite our rules
        content: z.string().transform((text) => withoutNulls(text).slice(0, MAX_HISTORY_CHARS)),
      }),
    )
    .max(MAX_HISTORY_ITEMS, `Send at most the last ${MAX_HISTORY_ITEMS} messages.`)
    .default([]),
});

const ipOf = (req) => ipKeyGenerator(req.ip);

/** Visitors share the demo personas, so those are counted by address, whichever persona they pick. */
const visitorKey = (req) => (req.user.isDemo ? `demo:${ipOf(req)}` : `user:${req.user.id}`);

/**
 * @param {object} ctx
 * @param {{ answer?: typeof answerQuestion, suggest?: typeof suggestionsFor }} [services] replaced in tests
 */
export function chatRoutes(ctx, { answer = answerQuestion, suggest = suggestionsFor } = {}) {
  const router = Router();
  const limits = [
    rateLimited({ windowMs: WINDOW_MS, limit: LIMIT_PER_IP, message: TOO_MANY, keyGenerator: ipOf }),
    rateLimited({
      windowMs: WINDOW_MS,
      limit: (req) => (req.user.isDemo ? LIMIT_PER_DEMO_VISITOR : LIMIT_PER_USER),
      message: TOO_MANY,
      keyGenerator: visitorKey,
    }),
  ];

  router.post("/chat", requireUser, limits, async (req, res) => {
    const { question, history } = parseInput(ChatSchema, req.body);
    res.json(await answer(ctx, { user: req.user, principals: req.principals, question, history }));
  });

  router.get("/suggestions", requireUser, async (req, res) => {
    res.json({ suggestions: await suggest(req.user) });
  });

  return router;
}
