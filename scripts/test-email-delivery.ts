import "dotenv/config";
import "reflect-metadata";
import { container } from "tsyringe";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import { EmailDeliveryService } from "../src/modules/email/email-delivery.service";
import { getEmailConfig } from "../src/modules/email/email-config";

async function main() {
  const config = getEmailConfig();
  if (!config.enabled || config.mode !== "test" || !config.testRecipient) throw new Error("Smoke test requires enabled email and test mode");
  const key = process.argv[2];
  if (!key || !/^[a-zA-Z0-9_-]{1,80}$/.test(key)) throw new Error("Supply a stable test key, e.g. e2-smoke-001");
  const prisma = container.resolve(PrismaService);
  try {
    const service = container.resolve(EmailDeliveryService);
    const input = { eventKey: key, kind: "E2_SMOKE_TEST", to: "example@example.invalid", subject: "Catha ERP — Email Delivery Test", text: "Email delivery architecture smoke test. No project notification has been scheduled." };
    const queued = await service.enqueue(input);
    if (!("id" in queued)) throw new Error("Email was not queued");
    const duplicate = await service.enqueue(input);
    if (!("id" in duplicate) || duplicate.id !== queued.id) throw new Error("Deduplication failed");
    const results = await Promise.all([service.deliver(queued.id), service.deliver(queued.id)]);
    const row = await prisma.emailDelivery.findUniqueOrThrow({ where: { id: queued.id } });
    console.log({ id: row.id, queued: queued.outcome, duplicate: duplicate.outcome, delivery: results.map(r => r.outcome), status: row.status, attempts: row.attempts });
    if (row.status !== "SENT" || row.attempts !== 1) throw new Error("Smoke test did not reach SENT with one attempt; inspect delivery state");
  } finally { await prisma.$disconnect(); }
}
main().catch(() => { console.error("Email delivery smoke test failed. Inspect configuration or EmailDelivery state; do not blindly retry uncertain sends."); process.exitCode = 1; });
