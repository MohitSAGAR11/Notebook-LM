import { Router } from "express";
import { requireAdmin } from "../auth/middleware.js";
import {
  createDriveSource,
  createSlackSource,
  defaultAccountEmail,
  deleteSource,
  listSources,
} from "../connectors/sources.js";
import { syncSource } from "../connectors/sync.js";

/** Connected sources. Admins only, on each route: a router-wide guard would also block the routers after this one. */
export function sourceRoutes(ctx) {
  const router = Router();

  router.get("/sources", requireAdmin, async (_req, res) => {
    res.json({ sources: await listSources(ctx), serviceAccountEmail: defaultAccountEmail(ctx) });
  });

  router.post("/sources/drive", requireAdmin, async (req, res) => {
    const source = await createDriveSource(ctx, req.body, { createdBy: req.user.id });
    res.status(201).json({ source, serviceAccountEmail: source.serviceAccountEmail });
  });

  router.post("/sources/slack", requireAdmin, async (req, res) => {
    res.status(201).json({ source: await createSlackSource(ctx, req.body, { createdBy: req.user.id }) });
  });

  router.post("/sources/:id/sync", requireAdmin, async (req, res) => {
    res.json({ source: await syncSource(ctx, req.params.id) });
  });

  router.delete("/sources/:id", requireAdmin, async (req, res) => {
    await deleteSource(ctx, req.params.id);
    res.status(204).end();
  });

  return router;
}
