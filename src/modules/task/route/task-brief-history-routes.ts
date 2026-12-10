import { Router, type Request, type Response, type NextFunction } from "express";
import { container } from "tsyringe";
import { PrismaService } from "../../prisma/prisma.service";
import { requirePermissions } from "../../../middleware/permission.middleware";
import { ApiError } from "../../../utils/api-error";
import { restoreBriefVersion } from "../service/brief-history-restore";
import { listBriefVersions, getBriefVersion } from "../service/brief-history-read";

export function registerTaskBriefHistoryRoutes(router: Router) {
  const handle = (fn: (db: PrismaService, actor: string, req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const actor = (req as Request & { user?: { id?: string } }).user?.id;
      if (!actor) throw new ApiError("Autentikasi tidak valid.", 401);
      const data = await fn(container.resolve(PrismaService), actor, req);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };
  const read = requirePermissions("task.read");
  router.get("/:id/brief-versions", read, handle((db, actor, req) => listBriefVersions(db, actor, req.params.id, req.query)));
  router.get("/:id/brief-versions/:version", read, handle((db, actor, req) => getBriefVersion(db, actor, req.params.id, req.params.version)));
  router.post("/:id/brief-versions/:version/restore", requirePermissions("task.read", "task.update"), handle((db, actor, req) => restoreBriefVersion(db, actor, req.params.id, req.params.version, req.body)));
}
