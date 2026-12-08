import type { Request, Response, NextFunction } from "express";
import { container } from "tsyringe";
import { PrismaService } from "../prisma/prisma.service";
import { refreshEnabled } from "./auth-session-http";
import { AuthSessionManagement, SessionManagementError, parseSessionPage, validateSessionId } from "./auth-session-management";

// Actor and current session come exclusively from authenticateToken, not request body/query.
function handle(action: "list" | "one" | "others") {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.set("Cache-Control", "private, no-store");
    if (!refreshEnabled()) { res.status(404).json({ success: false, code: "AUTH_REFRESH_DISABLED", message: "Pengelolaan sesi belum diaktifkan." }); return; }
    const actor = (req as Request & { user?: { id?: unknown; sessionId?: unknown } }).user;
    if (typeof actor?.id !== "string" || typeof actor.sessionId !== "string" || !actor.id || !actor.sessionId) { res.status(401).json({ success: false, code: "AUTH_TOKEN_INVALID", message: "Sesi tidak lagi valid." }); return; }
    try {
      const service = new AuthSessionManagement(container.resolve(PrismaService));
      const data = action === "list" ? await service.list(actor.id, actor.sessionId, parseSessionPage(req.query.page)) : action === "one" ? await service.revokeOther(actor.id, actor.sessionId, validateSessionId(req.params.id)) : await service.revokeOthers(actor.id, actor.sessionId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      if (error instanceof SessionManagementError) { res.status(error.status).json({ success: false, code: error.code, message: error.message }); return; }
      next(error);
    }
  };
}
export const listSessions = handle("list");
export const revokeOtherSession = handle("one");
export const revokeAllOtherSessions = handle("others");
