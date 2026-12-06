import { renderProjectDeadlineHtml } from "./project-deadline.template";
import type { DeadlineConfig } from "./project-deadline.config";
import type { EmailInput } from "./email-payload";
import { normalizeEmail } from "./email-config";

const DAY = 86400000;
const WIB = 7 * 3600000;
export const DEADLINE_KIND = "PROJECT_DEADLINE";
export const ELIGIBLE_STATUSES = ["PLANNING", "IN_PROGRESS", "INTERNAL_REVIEW", "PENDING_CLIENT_APPROVAL", "CLIENT_REVISION"] as const;
export const MILESTONES = [7, 3, 1, 0, -1] as const;
export type DeadlineProject = {
  id: string; projectCode: string; name: string; status: string;
  targetEndDate: Date; actualEndDate: Date | null;
  client: { companyName: string };
  projectManager: { name: string; email: string; isActive: boolean };
};
// Jakarta has a fixed UTC+07:00 offset. Compare calendar days, not elapsed hours.
export function jakartaDay(date: Date): number {
  const time = date.getTime();
  if (!Number.isFinite(time)) throw new Error("Invalid deadline date");
  return Math.floor((time + WIB) / DAY);
}
export function jakartaDate(date: Date): string {
  return new Date(jakartaDay(date) * DAY).toISOString().slice(0, 10);
}
export function deadlineWindow(now: Date) {
  const day = jakartaDay(now);
  return { gte: new Date((day - 1) * DAY - WIB), lt: new Date((day + 8) * DAY - WIB) };
}
export function deadlineMilestone(now: Date, deadline: Date) {
  const days = jakartaDay(deadline) - jakartaDay(now);
  return MILESTONES.find(value => value === days) ?? null;
}
export function milestoneLabel(days: number): string {
  return days === -1 ? "H+1" : days === 0 ? "H-0" : `H-${days}`;
}
const cleanHeader = (s: string) => s.replace(/[\r\n\u0000-\u001f\u007f]+/g, " ").trim();
export function planDeadline(project: DeadlineProject, now: Date, config: DeadlineConfig): EmailInput | null {
  if (!(ELIGIBLE_STATUSES as readonly string[]).includes(project.status) || project.actualEndDate !== null) return null;
  const days = deadlineMilestone(now, project.targetEndDate);
  if (days === null) return null;
  if (config.recipientMode === "manager" && !project.projectManager.isActive) return null;
  const to = normalizeEmail(config.recipientMode === "monitor" ? config.monitorRecipient : project.projectManager.email);
  const date = jakartaDate(project.targetEndDate);
  const label = milestoneLabel(days);
  const heading = days === -1 ? "Project Overdue" : days === 0 ? "Project Deadline Today" : days === 1 ? "Urgent — Project Deadline Tomorrow" : `Project Deadline Reminder — ${days} Days Left`;
  const subject = Array.from(cleanHeader(`[Catha ERP] ${heading} — ${project.projectCode} ${project.name}`)).slice(0, 95).join(""); // bounded UTF-16 length (<200)
  const text = [
    `Hello ${config.recipientMode === "monitor" ? "Catha Digital Team" : project.projectManager.name},`,
    "", `${heading} (${label}).`, "",
    `Project: ${project.projectCode} — ${project.name}`,
    `Client: ${project.client.companyName}`,
    `Project Manager: ${project.projectManager.name}${project.projectManager.isActive ? "" : " (inactive)"}`,
    `Deadline: ${date} (WIB)`, `Status: ${project.status}`, "",
    `View project: ${config.appUrl}/internal/projects/${encodeURIComponent(project.id)}`, "",
    "This is an automated reminder from Catha ERP. Please review the project progress.",
  ].join("\n");
  const html = renderProjectDeadlineHtml({
    days,
    greeting: config.recipientMode === "monitor" ? "Catha Digital Team" : project.projectManager.name,
    projectCode: project.projectCode,
    projectName: project.name,
    clientName: project.client.companyName,
    managerName: project.projectManager.name + (project.projectManager.isActive ? "" : " (inactive)"),
    deadline: date,
    status: project.status,
    projectUrl: `${config.appUrl}/internal/projects/${encodeURIComponent(project.id)}`,
  });
  return { kind: DEADLINE_KIND, entityId: project.id, eventKey: `deadline:v1:${date}:${label}`, to, subject, text, html };
}
