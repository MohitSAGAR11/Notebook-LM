import { Router } from "express";
import { requireUser } from "../auth/middleware.js";
import { knowledgeGaps, qualityReport } from "../quality/read.js";

export function qualityRoutes(ctx) {
  const router = Router();

  router.get("/quality", requireUser, async (_req, res) => {
    res.json(await qualityReport(ctx));
  });

  router.get("/gaps", requireUser, async (req, res) => {
    res.json(await knowledgeGaps(ctx, { user: req.user }));
  });

  return router;
}
