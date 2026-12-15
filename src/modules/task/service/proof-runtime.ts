import type {Prisma} from '@prisma/client';
import {ApiError} from '../../../utils/api-error';
export function proofDatabaseMode(env:NodeJS.ProcessEnv=process.env){return env.NODE_ENV==='development'?'DEVELOPMENT':env.NODE_ENV==='production'?'PRODUCTION':null;}
export async function requireProofDatabase(tx:Prisma.TransactionClient){
 const mode=proofDatabaseMode();if(!mode)throw new ApiError('Mode database proof tidak didukung.',409);
 const rows=await tx.$queryRaw<{ok:boolean}[]>`SELECT COALESCE(current_schema()='public' AND ((${mode}='DEVELOPMENT' AND current_database()='development') OR (${mode}='PRODUCTION' AND current_database()='erp_catha' AND current_user='catha_runtime'))
 AND obj_description(to_regclass('public."TaskProofRevision"'),'pg_class')='CATHA_APPROVAL_AP2_' || ${mode}
 AND obj_description(to_regclass('public."TaskProofAsset"'),'pg_class')='CATHA_APPROVAL_AP4_' || ${mode}
 AND obj_description(to_regclass('public."TaskProofAnnotation"'),'pg_class')='CATHA_APPROVAL_AP4_' || ${mode}
 AND obj_description(to_regclass('public."TaskProofHandoff"'),'pg_class')='CATHA_APPROVAL_AP6_' || ${mode}
 AND (SELECT count(*) FROM pg_constraint WHERE conrelid IN (to_regclass('public."TaskProofRevision"'),to_regclass('public."TaskProofAsset"'),to_regclass('public."TaskProofAnnotation"'),to_regclass('public."TaskProofHandoff"')) AND convalidated AND conname IN ('TaskProofRevision_pkey','TaskProofRevision_taskId_fkey','TaskProofRevision_submittedById_fkey','TaskProofRevision_decidedById_fkey','TaskProofRevision_taskId_version_key','TaskProofRevision_version_check','TaskProofRevision_content_check','TaskProofRevision_state_check','TaskProofAsset_pkey','TaskProofAsset_revisionId_fkey','TaskProofAsset_format_check','TaskProofAsset_bytes_check','TaskProofAsset_hash_check','TaskProofAnnotation_pkey','TaskProofAnnotation_revisionId_fkey','TaskProofAnnotation_createdById_fkey','TaskProofAnnotation_resolvedById_fkey','TaskProofAnnotation_coordinates_check','TaskProofAnnotation_state_check','TaskProofHandoff_pkey','TaskProofHandoff_deliverableId_key','TaskProofHandoff_approvalId_key','TaskProofHandoff_revisionId_fkey','TaskProofHandoff_deliverableId_fkey','TaskProofHandoff_approvalId_fkey','TaskProofRevision_reviewer_state_check','TaskProofRevision_reviewer_revision_check'))=27
 AND (SELECT count(*) FROM pg_index WHERE indexrelid IN (SELECT to_regclass('public.' || quote_ident(n)) FROM unnest(ARRAY['TaskProofRevision_one_pending_idx','TaskProofRevision_submittedById_idx','TaskProofRevision_decidedById_idx','TaskProofAnnotation_revisionId_resolvedAt_idx','TaskProofAnnotation_createdById_idx','TaskProofAnnotation_resolvedById_idx']) AS names(n)) AND indisvalid AND indisready)=6
 AND EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public."TaskProofRevision_one_pending_idx"') AND indisunique AND indisvalid AND indpred IS NOT NULL)
 AND (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A') AND ((tgrelid=to_regclass('public."Deliverable"') AND tgname='proof_handoff_deliverable_guard') OR (tgrelid=to_regclass('public."Project"') AND tgname='proof_handoff_project_guard')))=2
 AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='TaskProofRevision' AND column_name IN ('reviewerId','reviewerName','reviewerAssignedAt','reviewerRevision'))=4
 AND col_description(to_regclass('public."TaskProofRevision"'),(SELECT attnum FROM pg_attribute WHERE attrelid=to_regclass('public."TaskProofRevision"') AND attname='reviewerRevision' AND NOT attisdropped))='CATHA_APPROVAL_AP6B_' || ${mode}
 AND has_table_privilege(current_user,to_regclass('public."TaskProofRevision"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofRevision"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofRevision"'),'UPDATE')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofAsset"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofAsset"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofAnnotation"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofAnnotation"'),'INSERT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofAnnotation"'),'UPDATE')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofHandoff"'),'SELECT')
 AND has_table_privilege(current_user,to_regclass('public."TaskProofHandoff"'),'INSERT'),false) AS ok`;
 if(rows[0]?.ok!==true)throw new ApiError('Database Approval & Proofing tidak terverifikasi.',409);
}
