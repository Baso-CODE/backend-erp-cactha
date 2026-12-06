import nodemailer from "nodemailer";
import { injectable } from "tsyringe";
import { normalizeEmail, type EmailConfig } from "./email-config";

@injectable()
export class SmtpMailService {
  async send(config: EmailConfig, message: { recipient: string; subject: string; textBody: string; htmlBody: string | null }) {
    if (!config.enabled) throw new Error("Email delivery disabled");
    const recipient = normalizeEmail(message.recipient);
    if (config.mode === "test" && recipient !== config.testRecipient) throw new Error("Test recipient mismatch");
    const transport = nodemailer.createTransport({
      host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure,
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    try {
      const info = await transport.sendMail({
        from: { name: config.fromName, address: config.user }, to: recipient,
        subject: config.mode === "test" ? `[TEST] ${message.subject}` : message.subject,
        text: message.textBody, html: message.htmlBody ?? undefined,
      });
      return { accepted: info.accepted.some((address: unknown) => typeof address === "string" && address.toLowerCase() === recipient), messageId: String(info.messageId ?? "").slice(0, 500) };
    } finally { transport.close(); }
  }
}
