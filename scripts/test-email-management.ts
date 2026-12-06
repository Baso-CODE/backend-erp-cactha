import "dotenv/config";
import "reflect-metadata";
import { container } from "tsyringe";
import { PrismaService } from "../src/modules/prisma/prisma.service";
import { getEmailConfig } from "../src/modules/email/email-config";
import { prepareEmail } from "../src/modules/email/email-payload";
import { getDeadlineConfig } from "../src/modules/email/project-deadline.config";
import { planDeadline } from "../src/modules/email/project-deadline";

async function main(){
  const args=process.argv.slice(2),key=args.find(a=>a.startsWith("--key="))?.slice(6),projectId=args.find(a=>a.startsWith("--project-id="))?.slice(13);
  if(!args.includes("--development-only")||args.some(a=>a!=="--development-only"&&!a.startsWith("--key=")&&!a.startsWith("--project-id=")))throw new Error("Explicit --development-only required");
  const mail=getEmailConfig(),config=getDeadlineConfig();
  if(process.env.NODE_ENV==="production"||mail.enabled||config.enabled||mail.mode!=="test"||mail.testRecipient!=="cathacontent@gmail.com")throw new Error("Requires development, both flags false, test mode and Catha test inbox");
  if(projectId&&!/^[0-9a-f-]{36}$/i.test(projectId))throw new Error("Invalid project ID");
  if((!projectId&&!key)||(projectId&&key)||(key&&!/^[A-Za-z0-9_-]{1,60}$/.test(key)))throw new Error("Supply either --key=... or --project-id=...");
  const db=container.resolve(PrismaService);
  try{
    if(projectId){
      const project=await db.project.findUnique({where:{id:projectId},select:{id:true,projectCode:true,name:true,status:true,targetEndDate:true,actualEndDate:true,client:{select:{companyName:true}},projectManager:{select:{name:true,email:true,isActive:true}}}});
      const input=project?planDeadline(project,new Date(),config):null;
      if(!input)throw new Error("Project must be eligible today");
      const data=prepareEmail(input,mail);
      const row=await db.emailDelivery.create({data,select:{id:true,status:true,kind:true,attempts:true}});
      console.log("Created genuine PENDING test reminder; SMTP not called:",row);
      return;
    }
    const statuses=["PENDING","FAILED","SENDING","UNKNOWN","SENT"] as const;
    const old=new Date(Date.now()-91*86400000),stale=new Date(Date.now()-31*60000);
    const rows=await db.$transaction(statuses.map(status=>{
      const data=prepareEmail({kind:"E5_MANAGEMENT_TEST",eventKey:`${key}:${status}`,to:"fixture@example.invalid",subject:`[FIXTURE] E5 ${key} ${status}`,text:"Synthetic development fixture. No SMTP send or real delivery occurred."},mail);
      return db.emailDelivery.create({data:{...data,status,attempts:status==="PENDING"?0:1,startedAt:status==="SENDING"?stale:null,...(status==="SENT"?{createdAt:old,updatedAt:old,sentAt:old}:{})},select:{id:true,status:true,kind:true}});
    }));
    console.log("Synthetic rows created, no SMTP send:",rows);
  }finally{await db.$disconnect();}
}
main().catch(()=>{console.error("Fixture creation stopped. Verify development DB, flags, arguments and existing deduplication keys.");process.exitCode=1;});
