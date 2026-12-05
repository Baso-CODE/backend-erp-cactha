import type { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";

// Same client.read scope semantics as ClientService.getAccessWhere.
export function clientReadWhere(scope: string, actorId: string, teamIds: string[] = []): Prisma.ClientWhereInput {
  switch (scope) {
    case "ALL": return {};
    case "OWN": return { accountManagerId: actorId };
    case "TEAM": return { accountManagerId: { in: teamIds } };
    default: throw new ApiError(`Scope ${scope} belum didukung untuk resource Client`, 403);
  }
}

export function taskClientFilter(clientId: string, clientWhere: Prisma.ClientWhereInput): Prisma.TaskWhereInput {
  return { project: { clientId, client: clientWhere } };
}
