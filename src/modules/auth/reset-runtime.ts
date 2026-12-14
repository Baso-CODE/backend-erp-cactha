import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { requireInvitationRuntime } from "../rbac/invitation-runtime";
import { requireAccountDatabase } from "./account-security-runtime";
export async function requireResetRuntime(tx:Prisma.TransactionClient){
 if(process.env.ACCOUNT_PASSWORD_RESET_ENABLED!=="true")throw new ApiError("Password recovery belum tersedia.",503);
 await requireInvitationRuntime(tx);
 await requireAccountDatabase(tx,"reset");
}
