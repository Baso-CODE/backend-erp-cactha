import { normalizeEmail } from "./email-config";

export type DeadlineConfig = {
  enabled: boolean;
  timezone: "Asia/Jakarta";
  cron: string;
  recipientMode: "monitor" | "manager";
  monitorRecipient: string;
  appUrl: string;
  maxPerRun: number;
};

export function getDeadlineConfig(env: NodeJS.ProcessEnv = process.env): DeadlineConfig {
  const enabled = env.PROJECT_DEADLINE_NOTIFICATION_ENABLED ?? "false";
  if (enabled !== "true" && enabled !== "false") throw new Error("Invalid deadline enabled flag");
  const timezone = env.PROJECT_DEADLINE_NOTIFICATION_TIMEZONE ?? "Asia/Jakarta";
  if (timezone !== "Asia/Jakarta") throw new Error("E3 supports Asia/Jakarta only");
  const recipientMode = env.PROJECT_DEADLINE_RECIPIENT_MODE ?? "monitor";
  if (recipientMode !== "monitor" && recipientMode !== "manager") throw new Error("Invalid deadline recipient mode");
  const monitorRecipient = normalizeEmail(env.PROJECT_DEADLINE_NOTIFICATION_RECIPIENT ?? "cathacontent@gmail.com");
  const cron = (env.PROJECT_DEADLINE_NOTIFICATION_CRON ?? "0 8 * * *").trim();
  if (!cron) throw new Error("Missing deadline cron expression");
  const limit = env.PROJECT_DEADLINE_MAX_PER_RUN ?? "20";
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) throw new Error("Deadline max per run must be 1–100");
  const url = new URL(env.APP_URL ?? "https://app.cathadigital.com");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("APP_URL must be an HTTPS origin");
  return { enabled: enabled === "true", timezone, cron, recipientMode, monitorRecipient, appUrl: url.origin, maxPerRun: Number(limit) };
}
