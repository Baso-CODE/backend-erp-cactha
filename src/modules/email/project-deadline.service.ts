import { Prisma } from "@prisma/client";
import { injectable } from "tsyringe";
import { PrismaService } from "../prisma/prisma.service";
import { EmailDeliveryService } from "./email-delivery.service";
import { getEmailConfig } from "./email-config";
import { prepareEmail } from "./email-payload";
import { getDeadlineConfig } from "./project-deadline.config";
import { deadlineWindow, ELIGIBLE_STATUSES, planDeadline } from "./project-deadline";

const selection = {
  id: true, projectCode: true, name: true, status: true, targetEndDate: true, actualEndDate: true,
  client: { select: { companyName: true } },
  projectManager: { select: { name: true, email: true, isActive: true } },
} satisfies Prisma.ProjectSelect;

@injectable()
export class ProjectDeadlineService {
  constructor(private readonly prisma: PrismaService, private readonly delivery: EmailDeliveryService) {}

  async run(options: { dryRun: boolean; now?: Date; testOnly?: boolean; projectId?: string; maxPerRun?: number }) {
    const config = getDeadlineConfig();
    const email = getEmailConfig();
    const now = options.now ?? new Date();
    if (!options.dryRun && options.now) throw new Error("Custom date is dry-run only");
    if (!options.dryRun && options.testOnly && email.mode !== "test") throw new Error("Manual sending requires test mode");
    const limit = options.maxPerRun ?? config.maxPerRun;
    if (!Number.isInteger(limit) || limit < 1 || limit > config.maxPerRun) throw new Error("Invalid run limit");
    const result = { dryRun: options.dryRun, mode: email.mode, disabled: false, scanned: 0, eligible: 0, skipped: 0, duplicates: 0, stale: 0, attempted: 0, sent: 0, failed: 0, unknown: 0, deferred: 0, errors: 0, preview: [] as { projectCode: string; eventKey: string; intendedRecipient: string; recipient: string | null }[] };
    if (!options.dryRun && (!config.enabled || !email.enabled)) { result.disabled = true; return result; }
    let cursor: string | undefined;
    for (;;) {
      const projects = await this.prisma.project.findMany({
        where: { status: { in: [...ELIGIBLE_STATUSES] }, actualEndDate: null, targetEndDate: deadlineWindow(now), ...(options.projectId ? { id: options.projectId } : {}), ...(cursor ? { AND: [{ id: { gt: cursor } }] } : {}) },
        orderBy: { id: "asc" }, take: 100, select: selection,
      });
      if (!projects.length) break;
      for (const project of projects) {
        result.scanned++;
        try {
          const input = planDeadline(project, now, config);
          if (!input) { result.skipped++; continue; }
          result.eligible++;
          if (options.dryRun) {
            if (result.preview.length < 100) result.preview.push({ projectCode: project.projectCode, eventKey: input.eventKey, intendedRecipient: input.to, recipient: email.mode === "test" ? email.testRecipient : input.to });
            continue;
          }
          const payload = prepareEmail(input, email);
          const existing = await this.prisma.emailDelivery.findUnique({ where: { deduplicationKey: payload.deduplicationKey } });
          // Terminal or in-flight states must never be retried by the scanner.
          if (existing && existing.status !== "PENDING") { result.duplicates++; continue; }
          if (result.attempted >= limit) { result.deferred++; continue; }
          // Re-read just before claiming delivery; skip obsolete deadlines or changed recipients.
          const current = await this.prisma.project.findUnique({ where: { id: project.id }, select: selection });
          const fresh = current ? planDeadline(current, new Date(), config) : null;
          if (!fresh) { result.stale++; continue; }
          const freshPayload = prepareEmail(fresh, email);
          if (freshPayload.deduplicationKey !== payload.deduplicationKey || freshPayload.payloadHash !== payload.payloadHash || (existing && existing.payloadHash !== freshPayload.payloadHash)) { result.stale++; continue; }
          // Count each send/claim attempt (including failures) toward the per-run cap.
          result.attempted++;
          const queued = existing ? { id: existing.id } : await this.delivery.enqueue(fresh);
          if (!("id" in queued) || !queued.id) { result.skipped++; continue; }
          const delivered = await this.delivery.deliver(queued.id);
          switch (delivered.outcome) {
            case "SENT": result.sent++; break;
            case "FAILED": result.failed++; break;
            case "UNKNOWN": result.unknown++; break;
            case "NOT_PENDING": result.duplicates++; break;
            default: result.skipped++; break;
          }
        } catch {
          // No SMTP secrets, addresses or message bodies in server logs.
          result.errors++;
          console.error(`[PROJECT_DEADLINE] projectId=${project.id} processing failed; inspect delivery history`);
        }
      }
      cursor = projects[projects.length - 1].id;
      if (projects.length < 100) break;
    }
    return result;
  }
}
