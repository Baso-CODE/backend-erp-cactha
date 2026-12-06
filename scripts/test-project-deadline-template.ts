import "dotenv/config";
import "reflect-metadata";
import { writeFile } from "node:fs/promises";
import { container } from "tsyringe";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import { EmailDeliveryService } from "../src/modules/email/email-delivery.service";
import { getEmailConfig } from "../src/modules/email/email-config";
import { getDeadlineConfig } from "../src/modules/email/project-deadline.config";
import { planDeadline } from "../src/modules/email/project-deadline";

async function main() {
  const args = process.argv.slice(2);
  const allowed = /^--(?:days|out|key)=.+$/;
  if (args.some(a => a !== "--send-test" && !allowed.test(a))) throw new Error("Unknown argument");
  const days = Number(args.find(a => a.startsWith("--days="))?.slice(7) ?? "1");
  if (![7,3,1,0,-1].includes(days)) throw new Error("Invalid milestone");
  const out = args.find(a => a.startsWith("--out="))?.slice(6) ?? "/tmp/catha-deadline-preview.html";
  const send = args.includes("--send-test");
  const key = args.find(a => a.startsWith("--key="))?.slice(6);
  // Fixed synthetic data: repeatable payload for the same milestone and test key.
  const now = new Date("2026-12-10T01:00:00Z");
  const config = { ...getDeadlineConfig(), recipientMode: "monitor" as const };
  const input = planDeadline({
    id:"00000000-0000-4000-8000-000000000001", projectCode:"DEMO-001", name:"DEMO — Website Development",
    status:"IN_PROGRESS", targetEndDate:new Date(now.getTime()+days*86400000), actualEndDate:null,
    client:{companyName:"Demo Client"}, projectManager:{name:"Demo Manager",email:"demo@example.invalid",isActive:true},
  },now,config);
  if (!input?.html) throw new Error("Template not generated");
  await writeFile(out,input.html,{flag:"w",mode:0o600});
  console.log(`Synthetic preview written: ${out}`);
  if (!send) return;
  const email=getEmailConfig();
  if (!email.enabled || email.mode!=="test" || email.testRecipient!=="cathacontent@gmail.com" || !key || !/^[a-zA-Z0-9_-]{1,80}$/.test(key)) throw new Error("Send requires test mode, Catha inbox and a stable test key");
  const prisma=container.resolve(PrismaService);
  try {
    const service=container.resolve(EmailDeliveryService);
    const queued=await service.enqueue({ ...input, kind:"E4_TEMPLATE_TEST", entityId:undefined, eventKey:`template:v1:${days}:${key}`, subject:`[DEMO] ${input.subject}`, text:input.text+"\n\nSynthetic preview only. The project link is illustrative." });
    if (!("id" in queued) || !queued.id) throw new Error("Test email not queued");
    const result=await service.deliver(queued.id);
    const row=await prisma.emailDelivery.findUniqueOrThrow({where:{id:queued.id}});
    console.log({queued:queued.outcome,delivery:result.outcome,status:row.status,attempts:row.attempts,hasHtml:Boolean(row.htmlBody)});
    if(row.status!=="SENT") process.exitCode=1;
  } finally { await prisma.$disconnect(); }
}
main().catch(()=>{console.error("Template test failed. Inspect arguments, configuration and delivery state before retrying.");process.exitCode=1;});
