import { Router } from "express";
import { MemoryStore } from "express-rate-limit";
import { z } from "zod";
import { requireUser, requireWriter } from "../auth/middleware.js";
import { personKey, rateLimited } from "../auth/rateLimit.js";
import {
  GUEST_LIMITS,
  GUEST_MAX_BODY_BYTES,
  GUEST_RECEIVE_TIMEOUT_MS,
  GUEST_UPLOADS_WAITING,
  UPLOAD_MAX_BODY_BYTES,
  UPLOAD_MAX_WAIT_MS,
  UPLOAD_RECEIVE_TIMEOUT_MS,
  UPLOADS_WAITING,
} from "../documents/limits.js";
import { createOneAtATime } from "../documents/oneAtATime.js";
import { createUploadParser, parseFileName } from "../documents/parseUpload.js";
import { listDocuments, parseDocumentId, readDocument } from "../documents/read.js";
import { receiveBody } from "../documents/receiveBody.js";
import { createUploadQueue } from "../documents/uploadQueue.js";
import { checkUpload, deleteOwnUpload, storeUpload } from "../documents/uploads.js";
import { HttpError, parseInput } from "../lib/errors.js";

const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const UPLOADS_PER_WINDOW = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const UPLOAD_TYPE = "application/octet-stream";
const RECEIVING = Object.freeze({ maxBytes: UPLOAD_MAX_BODY_BYTES, timeoutMs: UPLOAD_RECEIVE_TIMEOUT_MS });
const RECEIVING_GUEST = Object.freeze({ maxBytes: GUEST_MAX_BODY_BYTES, timeoutMs: GUEST_RECEIVE_TIMEOUT_MS });

const CheckBody = z.object({
  name: z.string().min(1).max(1000),
  passages: z.number().int().min(1),
  room: z.number().int().min(1),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
});
const PageQuery = z.object({
  from: z.coerce.number().int().min(0).max(1_000_000).optional(),
  passage: z.guid().optional().catch(undefined), // a link to a passage that is gone still opens its document
});

/** Aborts when the person's connection closes, whether or not they got an answer. */
function hangUpSignal(res) {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  return controller.signal;
}

const readerOf = (req) => ({ user: req.user, principals: req.principals });

/** The page used to send the file itself. A tab that was open before that changed can only be told to reload. */
function assertCurrentPage(req, _res, next) {
  if (req.is(UPLOAD_TYPE)) return next();
  throw new HttpError(410, "This page is out of date. Reload it, then add the file again.", { code: "page_outdated" });
}

export function documentRoutes(ctx) {
  const router = Router();
  const oneAtATime = createOneAtATime();
  const inUploadQueue = createUploadQueue({ maxWaiting: UPLOADS_WAITING, maxWaitMs: UPLOAD_MAX_WAIT_MS });
  const inGuestLine = createUploadQueue({ maxWaiting: GUEST_UPLOADS_WAITING, maxWaitMs: UPLOAD_MAX_WAIT_MS });
  const uploadLimit = () =>
    rateLimited({
      windowMs: UPLOAD_WINDOW_MS,
      limit: UPLOADS_PER_WINDOW,
      keyGenerator: personKey,
      message: "That's a lot of uploads. Wait a few minutes and try again.",
    });
  const guestFiles = new MemoryStore();
  const uploadLimits = [
    uploadLimit(),
    rateLimited({
      windowMs: DAY_MS,
      limit: GUEST_LIMITS.filesPerDay,
      skip: (req) => !req.user.isGuest,
      store: guestFiles,
      keyGenerator: personKey,
      message: "That's all the files without an account for today. Try again tomorrow.",
    }),
  ];

  // The limiter's own `skipFailedRequests` would also forgive people who hang up
  // before the answer, although their file is kept.
  const countingOnlyKeptFiles = async (req, work) => {
    try {
      return await work();
    } catch (err) {
      if (req.user.isGuest) await guestFiles.decrement(personKey(req));
      throw err;
    }
  };

  const takeTurn = (req, signal, work) => {
    if (!req.user.isGuest) return inUploadQueue(signal, work);
    return inGuestLine(signal, () => inUploadQueue(signal, work));
  };

  router.get("/documents", requireUser, async (req, res) => {
    res.json({ documents: await listDocuments(ctx, readerOf(req)) });
  });

  router.get("/documents/:id", requireUser, async (req, res) => {
    const { from, passage } = parseInput(PageQuery, req.query);
    res.json(await readDocument(ctx, readerOf(req), parseDocumentId(req.params.id), { from, passageId: passage }));
  });

  router.post("/documents/check", requireWriter, uploadLimit(), async (req, res) => {
    const { name, ...file } = parseInput(CheckBody, req.body);
    parseFileName(name);
    res.json(await checkUpload(ctx, { user: req.user, ...file }));
  });

  // Every check that doesn't need the file runs before a byte of it is read, and
  // so does the wait in the queue: waiting files stay on their senders' side.
  router.post("/documents", requireWriter, assertCurrentPage, uploadLimits, async (req, res) => {
    const handle = async () => {
      const parser = createUploadParser();
      await receiveBody(req, res, { ...(req.user.isGuest ? RECEIVING_GUEST : RECEIVING), onPiece: parser.add });
      return storeUpload(ctx, { user: req.user, file: await parser.end() });
    };
    const inTurn = () => oneAtATime(personKey(req), () => takeTurn(req, hangUpSignal(res), handle));
    const document = await countingOnlyKeptFiles(req, inTurn);
    res.status(201).json({ document });
  });

  router.delete("/documents/:id", requireWriter, async (req, res) => {
    await deleteOwnUpload(ctx, readerOf(req), parseDocumentId(req.params.id));
    res.status(204).end();
  });

  return router;
}
