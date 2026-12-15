import type { Prisma } from '@prisma/client';
import { ApiError } from '../../../utils/api-error';
export const MARKER='CATHA_TASK_AUTOMATION_TA1_TA2_DEVELOPMENT';
export const RELEASE_MARKER='CATHA_TASK_AUTOMATION_TA8_PRODUCTION';
export function automationEnabled(env:NodeJS.ProcessEnv=process.env){return env.TASK_AUTOMATION_ENABLED==='true'&&(env.NODE_ENV==='development'||(env.NODE_ENV==='production'&&env.TASK_AUTOMATION_PRODUCTION_ENABLED==='true'));}
export function workerEnabled(env:NodeJS.ProcessEnv=process.env){return automationEnabled(env)&&env.TASK_AUTOMATION_WORKER_ENABLED==='true';}
export async function automationProjectAllowed(tx:Prisma.TransactionClient,id:string):Promise<boolean>{
 if(!automationEnabled())return false;
 const rows=await tx.$queryRaw<{enabled:boolean}[]>`SELECT "enabled" FROM public."ProjectAutomationSetting" WHERE "projectId"=${id} FOR SHARE`;
 return rows[0]?.enabled===true;
}
export const SETTINGS_DEV_MARKER='CATHA_TASK_AUTOMATION_TA12_DEVELOPMENT';
export const SETTINGS_PROD_MARKER='CATHA_TASK_AUTOMATION_TA12_PRODUCTION';
export function automationTaskWhere():Prisma.TaskWhereInput{return process.env.NODE_ENV==='development'?{title:{startsWith:'TA QA '},project:{name:{startsWith:'TA QA '}}}:{};}
export async function requireAutomationDatabase(tx:Prisma.TransactionClient){
 if(!automationEnabled())throw new ApiError('Task Automation belum aktif.',409);
 const rows=await tx.$queryRaw<{db:string;schema:string;role:string;dev:boolean;prod:boolean;ready:boolean;settingsMarker:string|null;settingsReady:boolean}[]>`SELECT current_database() AS db,current_schema() AS schema,current_user AS role,
 COALESCE(obj_description(to_regclass('public."TaskAutomationRule"'),'pg_class')='CATHA_TASK_AUTOMATION_TA1_TA2_DEVELOPMENT' AND obj_description(to_regclass('public."TaskAutomationEvent"'),'pg_class')='CATHA_TASK_AUTOMATION_TA1_TA2_DEVELOPMENT' AND obj_description(to_regclass('public."TaskAutomationExecution"'),'pg_class')='CATHA_TASK_AUTOMATION_TA1_TA2_DEVELOPMENT',false) AS dev,
 COALESCE(obj_description(to_regclass('public."TaskAutomationRule"'),'pg_class')='CATHA_TASK_AUTOMATION_TA8_PRODUCTION' AND obj_description(to_regclass('public."TaskAutomationEvent"'),'pg_class')='CATHA_TASK_AUTOMATION_TA8_PRODUCTION' AND obj_description(to_regclass('public."TaskAutomationExecution"'),'pg_class')='CATHA_TASK_AUTOMATION_TA8_PRODUCTION',false) AS prod,
 ( (SELECT count(*) FROM pg_constraint WHERE conrelid IN (to_regclass('public."TaskAutomationRule"'),to_regclass('public."TaskAutomationEvent"'),to_regclass('public."TaskAutomationExecution"')) AND contype='c' AND convalidated)=15 AND (SELECT count(*) FROM pg_index WHERE indexrelid IN (to_regclass('public."TaskAutomationEvent_projectId_dedupeKey_key"'),to_regclass('public."TaskAutomationExecution_eventId_ruleId_key"')) AND indisunique AND indisvalid)=2 AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public."TaskAutomationEvent"') AND conname='TaskAutomationEvent_attempts_check' AND convalidated) AND EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public."TaskAutomationEvent_status_nextAttemptAt_createdAt_id_idx"') AND indisvalid) AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='TaskAutomationEvent' AND column_name IN ('attempts','nextAttemptAt','lastFailure'))=3) AS ready,
 obj_description(to_regclass('public."ProjectAutomationSetting"'),'pg_class') AS "settingsMarker",
 ((SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='ProjectAutomationSetting' AND column_name IN ('projectId','enabled','revision','updatedAt'))=4
 AND (SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public."ProjectAutomationSetting"') AND convalidated AND conname IN ('ProjectAutomationSetting_pkey','ProjectAutomationSetting_projectId_fkey','ProjectAutomationSetting_revision_check'))=3
 AND EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public."ProjectAutomationSetting_enabled_projectId_idx"') AND indisvalid)) AS "settingsReady"`;
 const r=rows[0];if(!r||r.schema!=='public'||!r.ready||!r.settingsReady||r.settingsMarker!==(process.env.NODE_ENV==='development'?SETTINGS_DEV_MARKER:SETTINGS_PROD_MARKER)||(process.env.NODE_ENV==='development'?r.db!=='development'||!r.dev:r.db!=='erp_catha'||r.role!=='catha_runtime'||!r.prod))throw new ApiError('Database Task Automation tidak terverifikasi.',409);
}
export async function assertAutomationTask(tx:Prisma.TransactionClient,id:string,projectId:string){if(!await automationProjectAllowed(tx,projectId)||!await tx.task.findFirst({where:{id,projectId,...automationTaskWhere()},select:{id:true}}))throw new ApiError('Automation task/project tidak tersedia.',404);}
