import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireUser } from "../auth/middleware.js";
import { listConflicts, setConflictStatus } from "../conflicts/read.js";
import { parseInput } from "../lib/errors.js";

const StatusSchema = z.object({ status: z.enum(["open", "resolved", "dismissed"]) });

export function conflictRoutes(ctx) {
  const router = Router();

  router.get("/conflicts", requireUser, async (req, res) => {
    res.json({ conflicts: await listConflicts(ctx, { principals: req.principals }) });
  });

  router.post("/conflicts/:id/status", requireAdmin, async (req, res) => {
    const { status } = parseInput(StatusSchema, req.body);
    const conflict = await setConflictStatus(ctx, {
      principals: req.principals,
      conflictId: req.params.id,
      status,
      userId: req.user.id,
    });
    res.json({ conflict });
  });

  return router;
}
