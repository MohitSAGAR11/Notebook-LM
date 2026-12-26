import { Router } from "express";
import { requireUser, requireWriter } from "../auth/middleware.js";
import { rateLimited } from "../auth/rateLimit.js";
import { createOneAtATime } from "../documents/oneAtATime.js";
import { listDocuments, parseDocumentId, readDocument } from "../documents/read.js";
import { receiveFile } from "../documents/receiveFile.js";
import { deleteOwnUpload, uploadDocument } from "../documents/uploads.js";

const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const UPLOADS_PER_WINDOW = 30;

const readerOf = (req) => ({ user: req.user, principals: req.principals });

/** @param {Parameters<typeof uploadDocument>[2]} [deps] replaces reading and storing in tests */
export function documentRoutes(ctx, deps) {
  const router = Router();
  const oneAtATime = createOneAtATime();
  const uploadLimit = rateLimited({
    windowMs: UPLOAD_WINDOW_MS,
    limit: UPLOADS_PER_WINDOW,
    keyGenerator: (req) => req.user.id,
    message: "That's a lot of uploads. Wait a few minutes and try again.",
  });

  router.get("/documents", requireUser, async (req, res) => {
    res.json({ documents: await listDocuments(ctx, readerOf(req)) });
  });

  router.get("/documents/:id", requireUser, async (req, res) => {
    res.json(await readDocument(ctx, readerOf(req), parseDocumentId(req.params.id)));
  });

  // Every check that doesn't need the file runs before a byte of it is read.
  router.post("/documents", requireWriter, uploadLimit, async (req, res) => {
    const document = await oneAtATime(req.user.id, async () => {
      const file = await receiveFile(req, res);
      return uploadDocument(ctx, { user: req.user, file }, deps);
    });
    res.status(201).json({ document });
  });

  router.delete("/documents/:id", requireWriter, async (req, res) => {
    await deleteOwnUpload(ctx, readerOf(req), parseDocumentId(req.params.id));
    res.status(204).end();
  });

  return router;
}
