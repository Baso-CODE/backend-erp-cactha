import { Prisma } from "@prisma/client";
import { injectable } from "tsyringe";
import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import { getEmailConfig } from "./email-config";
import { EmailDeliveryService } from "./email-delivery.service";
import {
  ACTIONS,
  REDACTED,
  STATUSES,
  allowedAction,
  dateBoundary,
  requireAction,
} from "./email-management-policy";
import { prepareEmail } from "./email-payload";
import { planDeadline } from "./project-deadline";
import { getDeadlineConfig } from "./project-deadline.config";
const listSelect = {
  id: true,
  kind: true,
  entityId: true,
  mode: true,
  intendedRecipient: true,
  recipient: true,
  subject: true,
  status: true,
  attempts: true,
  startedAt: true,
  sentAt: true,
  smtpMessageId: true,
  lastError: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.EmailDeliverySelect;
function scalar(v: unknown, max = 200) {
  if (v === undefined) return "";
  if (typeof v !== "string" || v.length > max)
    throw new ApiError("Invalid query", 400);
  return v.trim();
}
@injectable()
export class EmailManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: EmailDeliveryService,
  ) {}
  private async owner(
    actorId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const user = await db.user.findFirst({
      where: {
        id: actorId,
        isActive: true,
        clientContact: { is: null },
        roles: { some: { role: { code: "OWNER", isActive: true } } },
      },
      select: { id: true },
    });
    if (!user) throw new ApiError("Akses OWNER internal diperlukan.", 403);
  }
  async list(actorId: string, q: Record<string, unknown>) {
    await this.owner(actorId);
    const page = Number(scalar(q.page, 8) || "1");
    if (!Number.isInteger(page) || page < 1 || page > 10000)
      throw new ApiError("Invalid page", 400);
    const status = scalar(q.status, 20);
    if (status && !(STATUSES as readonly string[]).includes(status))
      throw new ApiError("Invalid status", 400);
    const mode = scalar(q.mode, 10);
    if (mode && !["test", "live"].includes(mode))
      throw new ApiError("Invalid mode", 400);
    const search = scalar(q.search);
    const from = scalar(q.from, 10),
      to = scalar(q.to, 10);
    const gte = from ? dateBoundary(from) : undefined,
      lt = to ? dateBoundary(to, true) : undefined;
    if (gte && lt && gte >= lt) throw new ApiError("Invalid date range", 400);
    const base: Prisma.EmailDeliveryWhereInput = {
      ...(mode ? { mode } : {}),
      ...(gte || lt ? { createdAt: { gte, lt } } : {}),
      ...(search
        ? {
            OR: [
              { subject: { contains: search, mode: "insensitive" } },
              { recipient: { contains: search, mode: "insensitive" } },
              { intendedRecipient: { contains: search, mode: "insensitive" } },
              { entityId: { contains: search } },
              { kind: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const where: Prisma.EmailDeliveryWhereInput = {
      ...base,
      ...(status ? { status: status as (typeof STATUSES)[number] } : {}),
    };
    const groupQuery = this.prisma.emailDelivery.groupBy({
      by: ["status"],
      where: base,
      orderBy: {
        status: "asc",
      },
      _count: {
        _all: true,
      },
    });

    const [rows, total, groups] = await this.prisma.$transaction([
      this.prisma.emailDelivery.findMany({
        where,
        select: listSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 20,
        take: 20,
      }),
      this.prisma.emailDelivery.count({ where }),
      groupQuery,
    ]);

    const stats = Object.fromEntries(
      STATUSES.map((s) => [
        s,
        groups.find((g) => g.status === s)?._count?._all ?? 0,
      ]),
    );
    return {
      rows,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / 20)),
      stats,
    };
  }
  async detail(actorId: string, id: string) {
    await this.owner(actorId);
    const row = await this.prisma.emailDelivery.findUnique({ where: { id } });
    if (!row) throw new ApiError("Email tidak ditemukan.", 404);
    const { payloadHash, deduplicationKey, htmlBody, ...data } = row;
    return {
      ...data,
      hasHtml: !!htmlBody,
      actions: ACTIONS.filter((a) => allowedAction(row, a, new Date())),
    };
  }
  async action(actorId: string, id: string, raw: unknown) {
    const input = requireAction(raw);
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.owner(actorId, tx);
      await tx.$queryRaw`SELECT "id" FROM "EmailDelivery" WHERE "id"=${id} FOR UPDATE`;
      const row = await tx.emailDelivery.findUnique({ where: { id } });
      if (!row) throw new ApiError("Email tidak ditemukan.", 404);
      if (
        row.updatedAt.toISOString() !== input.expectedUpdatedAt ||
        !allowedAction(row, input.action, new Date())
      )
        throw new ApiError(
          "Status atau versi email berubah, atau tindakan tidak diizinkan.",
          409,
        );
      let data: Prisma.EmailDeliveryUpdateInput;
      if (input.action === "retry") {
        const config = getDeadlineConfig(),
          mail = getEmailConfig();
        if (
          !config.enabled ||
          !mail.enabled ||
          row.mode !== mail.mode ||
          !row.entityId
        )
          throw new ApiError(
            "Feature flags, delivery mode atau project tidak sesuai.",
            409,
          );
        const p = await tx.project.findUnique({
          where: { id: row.entityId },
          select: {
            id: true,
            projectCode: true,
            name: true,
            status: true,
            targetEndDate: true,
            actualEndDate: true,
            client: { select: { companyName: true } },
            projectManager: {
              select: { name: true, email: true, isActive: true },
            },
          },
        });
        const plan = p ? planDeadline(p, new Date(), config) : null;
        const fresh = plan ? prepareEmail(plan, mail) : null;
        if (!fresh || fresh.deduplicationKey !== row.deduplicationKey)
          throw new ApiError(
            "Reminder tidak lagi relevan atau penerima berubah. Jangan kirim ulang.",
            409,
          );
        // Only an unsent/explicitly failed reminder can receive updated content.
        data = {
          status: "PENDING",
          subject: fresh.subject,
          textBody: fresh.textBody,
          htmlBody: fresh.htmlBody,
          payloadHash: fresh.payloadHash,
          lastError: null,
          startedAt: null,
        };
      } else if (input.action === "cancel")
        data = { status: "CANCELLED", lastError: "Cancelled by OWNER" };
      else if (input.action === "recover")
        data = {
          status: "UNKNOWN",
          lastError: "Stale SENDING reconciled; acceptance uncertain",
        };
      else if (input.action === "confirm")
        data = {
          status: "SENT",
          sentAt: new Date(),
          lastError:
            "Receipt manually confirmed by OWNER; timestamp is confirmation time",
        };
      else data = { subject: REDACTED, textBody: REDACTED, htmlBody: null };
      const updated = await tx.emailDelivery.update({ where: { id }, data });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: `EMAIL_${input.action.toUpperCase()}`,
          entity: "EmailDelivery",
          entityId: id,
          details: {
            note: input.note,
            beforeStatus: row.status,
            afterStatus: updated.status,
            attempts: row.attempts,
            beforePayloadHash: row.payloadHash,
            afterPayloadHash: updated.payloadHash,
          },
        },
      });
      return updated.status;
    });
    if (input.action === "retry") return this.delivery.deliver(id); // no transaction across SMTP
    return { outcome };
  }
}
