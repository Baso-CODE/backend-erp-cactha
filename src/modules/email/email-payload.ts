import { createHash } from "node:crypto";
import { normalizeEmail, type EmailConfig } from "./email-config";
export type EmailInput = { eventKey: string; kind: string; entityId?: string; to: string; subject: string; text: string; html?: string };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function field(value: unknown, max: number, header = false): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || (header && /[\r\n]/.test(value))) throw new Error("Invalid email payload");
  return value;
}
export function prepareEmail(input: EmailInput, config: EmailConfig) {
  const eventKey = field(input.eventKey, 500, true);
  const kind = field(input.kind, 80, true);
  const entityId = input.entityId === undefined ? null : field(input.entityId, 128, true);
  const intendedRecipient = normalizeEmail(input.to);
  const recipient = config.mode === "test" ? config.testRecipient : intendedRecipient;
  if (!recipient) throw new Error("Test recipient is required");
  const subject = field(input.subject, 200, true);
  const textBody = field(input.text, 30000);
  const htmlBody = input.html === undefined ? null : field(input.html, 100000);
  const deduplicationKey = hash(["v1", config.mode, kind, entityId, eventKey, intendedRecipient, recipient]);
  const payloadHash = hash([subject, textBody, htmlBody]);
  return { deduplicationKey, payloadHash, kind, entityId, mode: config.mode, intendedRecipient, recipient, subject, textBody, htmlBody };
}
