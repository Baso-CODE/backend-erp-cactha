import {Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {automationProjectAllowed,automationTaskWhere,requireAutomationDatabase,workerEnabled} from './automation-runtime';
import {processAutomationEvent,scanAutomationOverdueTask} from './automation-executor';
import {failurePlan,MAX_ATTEMPTS} from './automation-retry';
const BATCH=10;
// Project and event locking in executor protects effects across replicas. Failure update is CAS on attempt count and PENDING status.
async function fail(db:PrismaService,row:{id:string;projectId:string;attempts:number},error:unknown){const code=error&&typeof error==='object'&&'code'in error?String(error.code):'';return db.$transaction(async tx=>{await requireAutomationDatabase(tx);if(!workerEnabled()||!await automationProjectAllowed(tx,row.projectId))return;const data=failurePlan(row.attempts,new Date(),code);await tx.taskAutomationEvent.updateMany({where:{id:row.id,projectId:row.projectId,status:'PENDING',attempts:row.attempts},data});});}
export async function runAutomationBatch(db:PrismaService){if(!workerEnabled())return {processed:0,failed:0,scanned:0};
 const candidates=await db.$transaction(async tx=>{await requireAutomationDatabase(tx);const project:Prisma.ProjectWhereInput={automationSetting:{is:{enabled:true}},...(process.env.NODE_ENV==='development'?{name:{startsWith:'TA QA '}}:{})};return tx.taskAutomationEvent.findMany({where:{status:'PENDING',attempts:{lt:MAX_ATTEMPTS},nextAttemptAt:{lte:new Date()},project,task:automationTaskWhere()},select:{id:true,projectId:true,attempts:true},orderBy:[{nextAttemptAt:'asc'},{createdAt:'asc'},{id:'asc'}],take:BATCH});});
 let processed=0,failed=0,scanned=0;
 for(const row of candidates){if(!workerEnabled())break;try{const result=await processAutomationEvent(db,row.projectId,row.id,true);if(result.status==='PROCESSED')processed++;}catch(e){failed++;try{await fail(db,row,e);}catch{console.error('[TA] Retry recording unavailable');}}}
 if(!workerEnabled())return {processed,failed,scanned};
 // Exclude already-captured due-date identity in SQL so older rows cannot starve newer tasks.
 const overdue=await db.$transaction(async tx=>{await requireAutomationDatabase(tx);const scope=process.env.NODE_ENV==='development'?Prisma.sql`p.name LIKE 'TA QA %' AND t.title LIKE 'TA QA %'`:Prisma.sql`TRUE`;return tx.$queryRaw<{id:string;projectId:string}[]>`SELECT t.id,t."projectId" FROM public."Task" t JOIN public."Project" p ON p.id=t."projectId" WHERE ${scope} AND EXISTS (SELECT 1 FROM public."ProjectAutomationSetting" s WHERE s."projectId"=p.id AND s.enabled=true) AND t."dueDate" < CURRENT_TIMESTAMP AT TIME ZONE 'UTC' AND t.status <> 'COMPLETED' AND EXISTS (SELECT 1 FROM public."TaskAutomationRule" r WHERE r."projectId"=p.id AND r.status='ACTIVE' AND r."triggerKind"='DUE_DATE_OVERDUE') AND NOT EXISTS (SELECT 1 FROM public."TaskAutomationEvent" e WHERE e."projectId"=p.id AND e."dedupeKey"='due:' || t.id || ':' || to_char(t."dueDate",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY t."dueDate",t.id LIMIT ${BATCH}`;});
 for(const row of overdue){if(!workerEnabled())break;try{if(await scanAutomationOverdueTask(db,row.projectId,row.id,true))scanned++;}catch{console.error('[TA] Overdue scan skipped due to validation or transaction failure');}}
 return {processed,failed,scanned};
}
