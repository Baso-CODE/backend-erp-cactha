import type {Prisma} from '@prisma/client';
import {ApiError} from '../../../utils/api-error';
export function timeDatabaseMode(env:NodeJS.ProcessEnv=process.env){return env.NODE_ENV==='development'?'DEVELOPMENT':env.NODE_ENV==='production'?'PRODUCTION':null;}
export async function requireTimeDatabase(tx:Prisma.TransactionClient){
 const mode=timeDatabaseMode();if(!mode)throw new ApiError('Mode database Time Tracking tidak didukung.',409);
 const rows=await tx.$queryRaw<{ok:boolean}[]>`SELECT COALESCE(current_schema()='public' AND ((${mode}='DEVELOPMENT' AND current_database()='development') OR (${mode}='PRODUCTION' AND current_database()='erp_catha' AND current_user='catha_runtime'))
 AND obj_description(to_regclass('public."TaskTimeEntry"'),'pg_class')='CATHA_TIME_TT2_' || ${mode}
 AND (SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public."TaskTimeEntry"') AND convalidated AND conname IN ('TaskTimeEntry_pkey','TaskTimeEntry_taskId_fkey','TaskTimeEntry_userId_fkey','TaskTimeEntry_interval_check','TaskTimeEntry_revision_check','TaskTimeEntry_note_check','TaskTimeEntry_void_check'))=7
 AND (SELECT count(*) FROM pg_index WHERE indrelid=to_regclass('public."TaskTimeEntry"') AND indexrelid IN (to_regclass('public."TaskTimeEntry_userId_startedAt_idx"'),to_regclass('public."TaskTimeEntry_taskId_startedAt_idx"')) AND indisvalid AND indisready)=2
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeEntry"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeEntry"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeEntry"'),'UPDATE')
 AND obj_description(to_regclass('public."TaskTimeTimer"'),'pg_class')='CATHA_TIME_TT4_' || ${mode}
 AND (SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public."TaskTimeTimer"') AND convalidated AND conname IN ('TaskTimeTimer_pkey','TaskTimeTimer_id_key','TaskTimeTimer_taskId_fkey','TaskTimeTimer_userId_fkey','TaskTimeTimer_minute_check'))=5
 AND (SELECT count(*) FROM pg_index WHERE indrelid=to_regclass('public."TaskTimeTimer"') AND indexrelid IN (to_regclass('public."TaskTimeTimer_taskId_idx"')) AND indisvalid AND indisready)=1
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeTimer"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeTimer"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimeTimer"'),'DELETE')
 AND obj_description(to_regclass('public."TaskTimesheetWeek"'),'pg_class')='CATHA_TIME_TT6_' || ${mode}
 AND (SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public."TaskTimesheetWeek"') AND convalidated AND conname IN ('TaskTimesheetWeek_pkey','TaskTimesheetWeek_userId_fkey','TaskTimesheetWeek_week_check','TaskTimesheetWeek_totals_check','TaskTimesheetWeek_revision_check','TaskTimesheetWeek_state_check'))=6
 AND (SELECT count(*) FROM pg_index WHERE indrelid=to_regclass('public."TaskTimesheetWeek"') AND indexrelid IN (to_regclass('public."TaskTimesheetWeek_weekStart_status_idx"')) AND indisvalid AND indisready)=1
 AND has_table_privilege(current_user,to_regclass('public."TaskTimesheetWeek"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimesheetWeek"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskTimesheetWeek"'),'UPDATE'),false) AS ok`;
 if(rows[0]?.ok!==true)throw new ApiError('Database Time Tracking & Timesheet tidak terverifikasi.',409);
}
