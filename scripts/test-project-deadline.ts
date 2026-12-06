import "dotenv/config";
import "reflect-metadata";
import { container } from "tsyringe";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import { ProjectDeadlineService } from "../src/modules/email/project-deadline.service";
import { getDeadlineConfig } from "../src/modules/email/project-deadline.config";
import { getEmailConfig } from "../src/modules/email/email-config";

async function main() {
  const args = process.argv.slice(2);
  const send = args.includes("--send-test");
  const date = args.find(a => a.startsWith("--date="))?.slice(7);
  const projectId = args.find(a => a.startsWith("--project-id="))?.slice(13);
  if (args.some(a => a !== "--send-test" && !a.startsWith("--date=") && !a.startsWith("--project-id="))) throw new Error("Unknown argument");
  if (projectId !== undefined && !/^[0-9a-f-]{36}$/i.test(projectId)) throw new Error("Invalid project ID");
  if (send && (date !== undefined || !projectId)) throw new Error("Test sending requires one actual project ID and no custom date");
  let now: Date | undefined;
  if (date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date must be YYYY-MM-DD");
    now = new Date(`${date}T08:00:00+07:00`);
    if (!Number.isFinite(now.getTime()) || now.toISOString().slice(0, 10) !== date) throw new Error("Invalid date");
  }
  const config = getDeadlineConfig();
  const email = getEmailConfig();
  if (send && (!config.enabled || !email.enabled || email.mode !== "test" || email.testRecipient !== "cathacontent@gmail.com")) throw new Error("Enable both flags, test mode and Catha test inbox for manual sending");
  const prisma = container.resolve(PrismaService);
  try {
    const result = await container.resolve(ProjectDeadlineService).run({ dryRun: !send, now, testOnly: true, projectId, maxPerRun: 1 });
    console.log(JSON.stringify(result, null, 2));
    if (result.errors || result.failed || result.unknown) process.exitCode = 1;
  } finally { await prisma.$disconnect(); }
}
main().catch(() => { console.error("Deadline test failed. Check arguments, configuration and database; do not blindly retry uncertain sends."); process.exitCode = 1; });
