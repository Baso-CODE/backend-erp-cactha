import cron from 'node-cron';
import {container} from 'tsyringe';
import {PrismaService} from '../modules/prisma/prisma.service';
import {workerEnabled} from '../modules/task/service/automation-runtime';
import {runAutomationBatch} from '../modules/task/service/automation-worker';
let initialized=false,running=false;
export function initializeTaskAutomationCron(){if(initialized||!workerEnabled())return;initialized=true;const db=container.resolve(PrismaService);cron.schedule('* * * * *',async()=>{if(running||!workerEnabled())return;running=true;try{const r=await runAutomationBatch(db);if(r.processed||r.failed||r.scanned)console.log(`[TA] processed=${r.processed} failed=${r.failed} scanned=${r.scanned}`);}catch{console.error('[TA] Worker unavailable or database guard rejected execution');}finally{running=false;}},{timezone:'UTC'});}
