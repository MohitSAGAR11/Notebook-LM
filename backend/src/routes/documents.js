import { Router } from "express";
import { requireUser, requireWriter } from "../auth/middleware.js";
import { personKey, rateLimited } from "../auth/rateLimit.js";
import {
  GUEST_LIMITS,
  GUEST_RECEIVE_TIMEOUT_MS,
  GUEST_UPLOADS_WAITING,
  UPLOAD_MAX_WAIT_MS,
  UPLOADS_WAITING,
} from "../documents/limits.js";
import { createOneAtATime } from "../documents/oneAtATime.js";
import { listDocuments, parseDocumentId, readDocument } from "../documents/read.js";
import { receiveFile } from "../documents/receiveFile.js";
import { createUploadQueue } from "../documents/uploadQueue.js";
import { deleteOwnUpload, uploadDocument } from "../documents/uploads.js";

const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const UPLOADS_PER_WINDOW = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Aborts when the person's connection closes, whether or not they got an answer. */
function hangUpSignal(res) {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  return controller.signal;
}

const readerOf = (req) => ({ user: req.user, principals: req.principals });

/** @param {Parameters<typeof uploadDocument>[2]} [deps] replaces reading and storing in tests */
export function documentRoutes(ctx, deps) {
  const router = Router();
  const oneAtATime = createOneAtATime();
  const inUploadQueue = createUploadQueue({ maxWaiting: UPLOADS_WAITING, maxWaitMs: UPLOAD_MAX_WAIT_MS });
  const inGuestLine = createUploadQueue({ maxWaiting: GUEST_UPLOADS_WAITING, maxWaitMs: UPLOAD_MAX_WAIT_MS });
  const uploadLimits = [
    rateLimited({
      windowMs: UPLOAD_WINDOW_MS,
      limit: UPLOADS_PER_WINDOW,
      keyGenerator: personKey,
      message: "That's a lot of uploads. Wait a few minutes and try again.",
    }),
    rateLimited({
      windowMs: DAY_MS,
      limit: GUEST_LIMITS.filesPerDay,
      skip: (req) => !req.user.isGuest,
      skipFailedRequests: true,
      keyGenerator: personKey,
      message: "That's all the files without an account for today. Try again tomorrow.",
    }),
  ];

  const takeTurn = (req, signal, work) => {
    if (!req.user.isGuest) return inUploadQueue(signal, work);
    return inGuestLine(signal, () => inUploadQueue(signal, work));
  };

  router.get("/documents", requireUser, async (req, res) => {
    res.json({ documents: await listDocuments(ctx, readerOf(req)) });
  });

  router.get("/documents/:id", requireUser, async (req, res) => {
    res.json(await readDocument(ctx, readerOf(req), parseDocumentId(req.params.id)));
  });

  // Every check that doesn't need the file runs before a byte of it is read, and
  // so does the wait in the queue: waiting files stay on their senders' side.
  router.post("/documents", requireWriter, uploadLimits, async (req, res) => {
    const handle = async () => {
      const file = await receiveFile(req, res, { timeoutMs: req.user.isGuest ? GUEST_RECEIVE_TIMEOUT_MS : undefined });
      return uploadDocument(ctx, { user: req.user, file }, deps);
    };
    const document = await oneAtATime(personKey(req), () => takeTurn(req, hangUpSignal(res), handle));
    res.status(201).json({ document });
  });

  router.delete("/documents/:id", requireWriter, async (req, res) => {
    await deleteOwnUpload(ctx, readerOf(req), parseDocumentId(req.params.id));
    res.status(204).end();
  });

  return router;
}
