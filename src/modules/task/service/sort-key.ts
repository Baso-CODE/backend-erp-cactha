import type { Prisma } from "@prisma/client";
// Keep label sort keys synchronized with option renames and value writes, using identical DB collation.
export async function refreshOptionSortKeys(tx:Prisma.TransactionClient,fieldId:string,taskId?:string){
 await tx.$executeRaw`
 UPDATE "TaskCustomFieldValue" AS v
 SET "textValue" = (SELECT string_agg(lower(o->>'label'), ' | ' ORDER BY lower(o->>'label') COLLATE "C", o->>'id')
 FROM jsonb_array_elements(f."options") AS o WHERE (o->>'id') = ANY(v."optionIds"))
 FROM "TaskCustomField" AS f
 WHERE f."id" = v."fieldId" AND f."id" = ${fieldId}
 AND f."type" IN ('SELECT','MULTI_SELECT') AND (${taskId??null}::text IS NULL OR v."taskId" = ${taskId??null})`;
}
