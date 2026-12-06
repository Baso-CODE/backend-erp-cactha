export type EmailMode = "test" | "live";
export type EmailConfig = {
  enabled: boolean; mode: EmailMode; testRecipient: string | null;
  host: string; port: number; secure: boolean; user: string; pass: string; fromName: string;
};

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid email address");
  const email = value.trim().toLowerCase();
  // Deliberately accept one ordinary mailbox, not address lists, display names or headers.
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)) throw new Error("Invalid email address");
  return email;
}
function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("Invalid email boolean configuration");
}
export function getEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const enabled = flag(env.EMAIL_NOTIFICATION_ENABLED, false);
  const mode = env.EMAIL_DELIVERY_MODE ?? "test";
  if (mode !== "test" && mode !== "live") throw new Error("Invalid EMAIL_DELIVERY_MODE");
  const testRecipient = env.EMAIL_TEST_RECIPIENT ? normalizeEmail(env.EMAIL_TEST_RECIPIENT) : null;
  if (mode === "test" && enabled && !testRecipient) throw new Error("EMAIL_TEST_RECIPIENT is required in test mode");
  const host = env.SMTP_HOST ?? "smtp.gmail.com";
  const port = Number(env.SMTP_PORT ?? "587");
  const secure = flag(env.SMTP_SECURE, false);
  if (host !== "smtp.gmail.com" || !((port === 587 && !secure) || (port === 465 && secure))) throw new Error("Invalid Gmail SMTP TLS configuration");
  const user = env.SMTP_USER ? normalizeEmail(env.SMTP_USER) : "";
  const pass = (env.SMTP_PASS ?? "").replace(/\s/g, "");
  if (enabled && (!user || pass.length !== 16)) throw new Error("SMTP_USER and 16-character app password required");
  if (env.MAIL_FROM_EMAIL && normalizeEmail(env.MAIL_FROM_EMAIL) !== user) throw new Error("MAIL_FROM_EMAIL must match SMTP_USER");
  const fromName = (env.MAIL_FROM_NAME ?? "Catha ERP Notification").trim();
  if (!fromName || fromName.length > 100 || /[\r\n]/.test(fromName)) throw new Error("Invalid MAIL_FROM_NAME");
  return { enabled, mode, testRecipient, host, port, secure, user, pass, fromName };
}
