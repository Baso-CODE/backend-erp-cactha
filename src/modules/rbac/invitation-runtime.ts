import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { requireAccountDatabase } from "../auth/account-security-runtime";
export async function requireInvitationRuntime(tx:Prisma.TransactionClient){
 if(process.env.ACCOUNT_INVITATION_ENABLED!=="true")throw new ApiError("Account invitation belum diaktifkan.",503);
 await requireAccountDatabase(tx,"invitation");
}

// D3 must review the actual existing data CHECK and apply this marker only
// after safely making name nullable and validating the new name invariant.
export async function requireBulkInvitationRuntime(tx:Prisma.TransactionClient){
 if(process.env.ACCOUNT_BULK_INVITATION_ENABLED!=="true")throw new ApiError("Bulk invitation belum diaktifkan.",503);
 await requireInvitationRuntime(tx);
 const rows=await tx.$queryRaw<{ok:boolean}[]>`SELECT (
 EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public."InternalAccountInvitation"') AND attname='name' AND NOT attnotnull AND NOT attisdropped)
 AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public."InternalAccountInvitation"') AND conname='InternalAccountInvitation_bui_name_check' AND contype='c' AND convalidated)
 ) AS ok`;
 if(rows[0]?.ok!==true)throw new ApiError("Migration BUI belum terverifikasi.",503);
}
