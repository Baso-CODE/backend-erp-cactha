// auth.router.ts

import { Router } from "express";
import { injectable } from "tsyringe";

import { authenticateToken } from "../../middleware/auth.middleware";
import { validateBody } from "../../middleware/validateBody.middleware";
import { listSessions, revokeOtherSession, revokeAllOtherSessions } from "./auth-session-management-http";
import { AuthController } from "./auth.controller";
import { authOriginGuard, refreshEnabled } from "./auth-session-http";
import { ChangePasswordDTO } from "./dto/change-password.dto";
import { LoginDTO } from "./dto/login.dto";
import { registerInvitationActivation } from "../rbac/invitation-http";
import { registerPasswordReset } from "./password-reset-http";

@injectable()
export class AuthRouter {
  private readonly router: Router = Router();

  constructor(private readonly authController: AuthController) {
    this.initializeRoutes();
  }

  private initializeRoutes = (): void => {
    registerInvitationActivation(this.router);
    registerPasswordReset(this.router);
    this.router.post(
      "/login",
      authOriginGuard,
      validateBody(LoginDTO),
      this.authController.login,
    );

    this.router.get("/me", authenticateToken, this.authController.me);
    this.router.get("/sessions", authenticateToken, listSessions);
    this.router.post("/sessions/revoke-others", authOriginGuard, authenticateToken, revokeAllOtherSessions);
    this.router.post("/sessions/:id/revoke", authOriginGuard, authenticateToken, revokeOtherSession);

    this.router.patch(
      "/change-password",
      authOriginGuard,
      authenticateToken,
      validateBody(ChangePasswordDTO),
      this.authController.changePassword,
    );

    this.router.post("/refresh", authOriginGuard, this.authController.refresh);
    this.router.post("/logout", authOriginGuard, (req, res, next) => {
      if (refreshEnabled()) { next(); return; }
      void authenticateToken(req, res, next);
    }, this.authController.logout);
  };

  getRouter(): Router {
    return this.router;
  }
}
