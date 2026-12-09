import cron from "node-cron";
import { container } from "tsyringe";
import { PrismaService } from "../modules/prisma/prisma.service";
import { executionEnabled } from "../modules/task/service/recurring-execution-contract";
import { runRecurringBatch } from "../modules/task/service/recurring-worker";
let initialized=false,running=false;
export function initializeRecurringTasksCron():void{
 if(initialized||!executionEnabled())return;
 initialized=true;const db=container.resolve(PrismaService);
 cron.schedule("* * * * *",async()=>{if(running||!executionEnabled())return;running=true;try{const r=await runRecurringBatch(db);if(r.processed)console.log(`[CRON][RECURRING_TASKS] processed=${r.processed} generated=${r.generated} failed=${r.failed} skipped=${r.skipped}`);}catch{console.error("[CRON][RECURRING_TASKS] Worker unavailable or database guard rejected execution");}finally{running=false;}},{timezone:"UTC"});
 console.log(`[CRON][RECURRING_TASKS] Worker initialized (${process.env.NODE_ENV})`);
}
