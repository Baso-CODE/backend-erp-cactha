import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { requireAccountDatabase } from "../auth/account-security-runtime";
export async function requireInvitationRuntime(tx:Prisma.TransactionClient){
 if(process.env.ACCOUNT_INVITATION_ENABLED!=="true")throw new ApiError("Account invitation belum diaktifkan.",503);
 await requireAccountDatabase(tx,"invitation");
}
