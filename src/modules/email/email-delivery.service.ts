import { Prisma } from "@prisma/client";
import { injectable } from "tsyringe";
import { PrismaService } from "../prisma/prisma.service";
import { getEmailConfig } from "./email-config";
import { prepareEmail, type EmailInput } from "./email-payload";
import { SmtpMailService } from "./smtp-mail.service";

@injectable()
export class EmailDeliveryService {
  constructor(private readonly prisma: PrismaService, private readonly smtp: SmtpMailService) {}

  async enqueue(input: EmailInput) {
    const config = getEmailConfig();
    if (!config.enabled) return { outcome: "DISABLED" as const };
    const data = prepareEmail(input, config);
    let row;
    try {
      row = await this.prisma.emailDelivery.create({ data });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const existing = await this.prisma.emailDelivery.findUnique({ where: { deduplicationKey: data.deduplicationKey } });
      if (!existing) throw error;
      if (existing.payloadHash !== data.payloadHash) throw new Error("Deduplication key already used with different email content");
      return { outcome: "EXISTS" as const, id: existing.id, status: existing.status };
    }
    return { outcome: "QUEUED" as const, id: row.id, status: row.status };
  }

  async deliver(id: string) {
    const config = getEmailConfig();
    if (!config.enabled) return { outcome: "DISABLED" as const };
    const row = await this.prisma.emailDelivery.findUnique({ where: { id } });
    if (!row) throw new Error("Email delivery not found");
    if (row.mode !== config.mode || (config.mode === "test" && row.recipient !== config.testRecipient)) return { outcome: "MODE_MISMATCH" as const };
    // The committed update is the claim. Never hold a DB transaction over SMTP I/O.
    const claim = await this.prisma.emailDelivery.updateMany({
      where: { id, status: "PENDING", mode: config.mode, recipient: row.recipient, payloadHash: row.payloadHash, updatedAt: row.updatedAt },
      data: { status: "SENDING", attempts: { increment: 1 }, startedAt: new Date() },
    });
    if (claim.count !== 1) return { outcome: "NOT_PENDING" as const };
    let result: Awaited<ReturnType<SmtpMailService["send"]>>;
    try { result = await this.smtp.send(config, row); }
    catch {
      // A socket failure can occur after acceptance. Do not automatically retry.
      await this.prisma.emailDelivery.update({ where: { id, status: "SENDING", attempts: row.attempts + 1 }, data: { status: "UNKNOWN", lastError: "SMTP outcome not confirmed; reconcile before retry" } });
      return { outcome: "UNKNOWN" as const };
    }
    // If persistence fails after SMTP acceptance, the record remains SENDING.
    // E5 must reconcile it, never blindly reset it to PENDING.
    if (!result.accepted) {
      await this.prisma.emailDelivery.update({ where: { id, status: "SENDING", attempts: row.attempts + 1 }, data: { status: "FAILED", lastError: "SMTP did not report recipient acceptance" } });
      return { outcome: "FAILED" as const };
    }
    await this.prisma.emailDelivery.update({ where: { id, status: "SENDING", attempts: row.attempts + 1 }, data: { status: "SENT", sentAt: new Date(), smtpMessageId: result.messageId, lastError: null } });
    return { outcome: "SENT" as const };
  }
}
