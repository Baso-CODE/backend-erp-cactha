import { NextFunction, Request, Response } from "express";
import { injectable } from "tsyringe";
import { AuthService } from "./auth.service";
import { REFRESH_COOKIE, clearSessionCookies, refreshEnabled, setSessionCookies } from "./auth-session-http";

@injectable()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.authService.login(req.body, req.get?.("User-Agent"));
      res.set("Cache-Control", "private, no-store");
      setSessionCookies(res, result.token, result.session);
      res.status(200).json({ success: true, message: "Login berhasil", data: { user: result.user } });
    } catch (error) { next(error); }
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.set("Cache-Control", "private, no-store");
    if (!refreshEnabled()) {
      res.status(404).json({ success: false, code: "AUTH_REFRESH_DISABLED", message: "Refresh session belum diaktifkan." });
      return;
    }
    try {
      const result = await this.authService.refreshSession(req.cookies?.[REFRESH_COOKIE]);
      if (!result) {
        clearSessionCookies(res);
        res.status(401).json({ success: false, code: "AUTH_TOKEN_INVALID", message: "Sesi tidak lagi valid. Silakan login kembali." });
        return;
      }
      setSessionCookies(res, result.token, result.session);
      res.status(200).json({ success: true, message: "Sesi diperbarui.", data: { expiresAt: result.session.expiresAt.toISOString() } });
    } catch (error) { next(error); }
  };

  me = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = (req as any).user;
      const user = await this.authService.getCurrentUser(authUser.id);
      res.set("Cache-Control", "private, no-store");
      res.status(200).json({ success: true, data: user });
    } catch (error) { next(error); }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // With refresh enabled, logout can revoke a session even if access expired.
      if (refreshEnabled()) await this.authService.revokeSession(req.cookies?.[REFRESH_COOKIE], req.cookies?.token);
      clearSessionCookies(res);
      res.set("Cache-Control", "private, no-store");
      res.status(200).json({ success: true, message: "Berhasil keluar sistem" });
    } catch (error) { next(error); }
  };

  changePassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authUser = (req as any).user;
      const result = await this.authService.changePassword(authUser.id, req.body);
      if (refreshEnabled()) clearSessionCookies(res);
      res.set("Cache-Control", "private, no-store");
      res.status(200).json({ success: true, message: result.message });
    } catch (error) { next(error); }
  };
}
