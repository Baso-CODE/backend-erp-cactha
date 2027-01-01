import { taskAssignedTo } from './task-assignment-scope';
import { AccessScope, Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import type { PrismaService } from "../../prisma/prisma.service";
import { assertDependencyLinkStatus, dependencyDatabaseReady, requireDependencyDatabase } from "./dependency-status-guard";
import { additionConflict, MAX_PROJECT_EDGES, normalizeCreate, normalizeList, normalizeDependencyOptions, uuid, visibleComponent, type GraphRecord, type Edge } from "./dependency-contract";

const taskSummary={id:true,taskCode:true,title:true,status:true} satisfies Prisma.TaskSelect;
const edgeSelect={id:true,kind:true,sourceTaskId:true,targetTaskId:true,createdAt:true,sourceTask:{select:taskSummary},targetTask:{select:taskSummary}} satisfies Prisma.TaskDependencySelect;
function validate<T>(fn:()=>T):T{try{return fn();}catch(e){throw new ApiError(e instanceof Error?e.message:"Dependency tidak valid.",400);}}
// Same precedence as AccessScopeService; resolve inside the transaction rather than trusting JWT scopes.
async function access(tx:Prisma.TransactionClient,actorId:string,permission:string):Promise<Prisma.TaskWhereInput>{
  const actor=await tx.user.findFirst({where:{id:actorId,isActive:true,roles:{none:{role:{code:"CLIENT",isActive:true}}}},select:{id:true}});
  if(!actor)throw new ApiError("Akun internal aktif diperlukan.",403);
  const roles=await tx.userRole.findMany({where:{userId:actorId,role:{isActive:true,permissions:{some:{permission:{code:permission}}}}},select:{role:{select:{permissions:{where:{permission:{code:permission}},select:{scope:true}}}}}});
  const scopes=roles.flatMap(r=>r.role.permissions.map(p=>p.scope));
  if(scopes.includes(AccessScope.ALL))return {};
  if(scopes.includes(AccessScope.TEAM)){
    const teams=await tx.teamMember.findMany({where:{userId:actorId,team:{isActive:true}},select:{team:{select:{members:{select:{userId:true}}}}}});
    return taskAssignedTo(teams.flatMap(t=>t.team.members.map(m=>m.userId)));
  }
  if(scopes.includes(AccessScope.PROJECT))return {project:{projectManagerId:actorId}};
  if(scopes.includes(AccessScope.CLIENT)||!scopes.includes(AccessScope.OWN))throw new ApiError("Permission dependency tidak tersedia.",403);
  return taskAssignedTo([actorId]);
}
async function accessible(tx:Prisma.TransactionClient,id:string,where:Prisma.TaskWhereInput){
  const row=await tx.task.findFirst({where:{AND:[{id},where]},select:{id:true,projectId:true,status:true}});
  if(!row)throw new ApiError("Task atau dependency tidak ditemukan atau tidak dapat diakses.",404);
  return row;
}
async function writeAccess(tx:Prisma.TransactionClient,actorId:string){
  return {AND:[await access(tx,actorId,"task.read"),await access(tx,actorId,"task.update"),await access(tx,actorId,"task.manage")]} satisfies Prisma.TaskWhereInput;
}
async function lockProject(tx:Prisma.TransactionClient,projectId:string){
  const result=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Project" WHERE "id"=${projectId} FOR UPDATE`;
  if(!result.length)throw new ApiError("Project tidak ditemukan.",404);
}
async function lockEndpoints(tx:Prisma.TransactionClient,actorId:string,edge:Pick<Edge,"sourceTaskId"|"targetTaskId">){
  const before=await writeAccess(tx,actorId);
  const source=await accessible(tx,edge.sourceTaskId,before),target=await accessible(tx,edge.targetTaskId,before);
  if(source.projectId!==target.projectId)throw new ApiError("Dependency hanya untuk task dalam project yang sama.",400);
  await lockProject(tx,source.projectId);
  const current=await writeAccess(tx,actorId);
  const a=await accessible(tx,source.id,current),b=await accessible(tx,target.id,current);
  if(a.projectId!==source.projectId||b.projectId!==source.projectId)throw new ApiError("Project task telah berubah.",409);
  return {projectId:source.projectId,sourceStatus:a.status,targetStatus:b.status};
}
async function transaction<T>(db:PrismaService,fn:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>{
  try{return await db.$transaction(async tx=>{await requireDependencyDatabase(tx);return fn(tx);},{timeout:20000,maxWait:5000,isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});}
  catch(e){const code=e&&typeof e==="object"&&"code" in e?e.code:null;if(code==="P2002"||code==="P2003"||code==="P2034"||code==="P2028")throw new ApiError("Dependency atau task telah berubah. Muat ulang dan coba kembali.",409);throw e;}
}
export async function listDependencies(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
  const id=validate(()=>uuid(rawId)),q=validate(()=>normalizeList(raw));
  return transaction(db,async tx=>{
    const read=await access(tx,actorId,"task.read");await accessible(tx,id,read);
    const where:Prisma.TaskDependencyWhereInput={AND:[{OR:[{sourceTaskId:id},{targetTaskId:id}]},{sourceTask:read},{targetTask:read}]};
    const rows=await tx.taskDependency.findMany({where,select:edgeSelect,orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(q.page-1)*q.limit,take:q.limit});
    const total=await tx.taskDependency.count({where});
    const editable=await optionalWriteAccess(tx,actorId);
    const ids=[id,...rows.map(r=>r.sourceTaskId===id?r.targetTaskId:r.sourceTaskId)];
    const allowed=new Set(editable?(await tx.task.findMany({where:{AND:[editable,{id:{in:ids}}]},select:{id:true}})).map(t=>t.id):[]);
    const canEdit=allowed.has(id);
    return {rows:rows.map(r=>({...r,canRemove:canEdit&&allowed.has(r.sourceTaskId)&&allowed.has(r.targetTaskId)})),total,page:q.page,limit:q.limit,canEdit};
  });
}
export async function createDependency(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
  const edge=validate(()=>normalizeCreate(rawId,raw));
  return transaction(db,async tx=>{
    const {projectId,sourceStatus,targetStatus}=await lockEndpoints(tx,actorId,edge);
    assertDependencyLinkStatus(edge.kind,sourceStatus,targetStatus);
    // Full project graph, never just the actor-visible subset, or a hidden path could close a cycle.
    const rows=await tx.taskDependency.findMany({where:{sourceTask:{projectId}},select:{kind:true,sourceTaskId:true,targetTaskId:true},take:MAX_PROJECT_EDGES+1});
    if(rows.some(r=>r.kind!=="BLOCKS"&&r.kind!=="RELATED"))throw new ApiError("Dependency graph tidak valid.",409);
    const conflict=additionConflict(rows as Edge[],edge);if(conflict)throw new ApiError(conflict,409);
    const row=await tx.taskDependency.create({data:edge,select:edgeSelect});
    await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"TaskDependency",entityId:row.id,details:{kind:edge.kind}}});
    return row;
  });
}
export async function deleteDependency(db:PrismaService,actorId:string,rawId:unknown,rawDependency:unknown){
  const id=validate(()=>uuid(rawId)),dependencyId=validate(()=>uuid(rawDependency));
  return transaction(db,async tx=>{
    const read=await access(tx,actorId,"task.read");await accessible(tx,id,read);
    const where:Prisma.TaskDependencyWhereInput={AND:[{id:dependencyId,OR:[{sourceTaskId:id},{targetTaskId:id}]},{sourceTask:read},{targetTask:read}]};
    const row=await tx.taskDependency.findFirst({where,select:{id:true,kind:true,sourceTaskId:true,targetTaskId:true}});
    if(!row)throw new ApiError("Task atau dependency tidak ditemukan atau tidak dapat diakses.",404);
    await lockEndpoints(tx,actorId,row);
    const result=await tx.taskDependency.deleteMany({where:{id:row.id,sourceTaskId:row.sourceTaskId,targetTaskId:row.targetTaskId,kind:row.kind}});
    if(result.count!==1)throw new ApiError("Dependency telah berubah. Muat ulang.",409);
    await tx.auditLog.create({data:{userId:actorId,action:"DELETE",entity:"TaskDependency",entityId:row.id,details:{kind:row.kind}}});
    return {id:row.id};
  });
}

async function optionalWriteAccess(tx:Prisma.TransactionClient,actorId:string):Promise<Prisma.TaskWhereInput|null>{
  try{return await writeAccess(tx,actorId);}catch(e){if(e instanceof ApiError&&e.status===403)return null;throw e;}
}
export async function dependencyOptions(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
  const id=validate(()=>uuid(rawId));
  const q=validate(()=>normalizeDependencyOptions(raw));
  return transaction(db,async tx=>{
    const scope=await writeAccess(tx,actorId);
    const current=await accessible(tx,id,scope);
    const where:Prisma.TaskWhereInput={AND:[scope,{projectId:current.projectId,id:{not:id}},...(q.search?[{OR:[{taskCode:{contains:q.search,mode:"insensitive" as const}},{title:{contains:q.search,mode:"insensitive" as const}}]}]:[])]};
    const rows=await tx.task.findMany({where,select:taskSummary,orderBy:[{taskCode:"asc"},{id:"asc"}],skip:(q.page-1)*q.limit,take:q.limit});
    const total=await tx.task.count({where});
    return {rows,total,page:q.page,limit:q.limit};
  });
}
// Only aggregate edges for which BOTH endpoints are readable. Counts describe visible relations,
// not all prerequisites. Never use these hints as an authorization or completion decision.
export async function attachDependencySummaries<T extends {id:string}>(tx:Prisma.TransactionClient,actorId:string,rows:T[]){
  if(rows.length===0||!await dependencyDatabaseReady(tx))return rows;
  let read:Prisma.TaskWhereInput;
  try{read=await access(tx,actorId,"task.read");}catch(e){if(e instanceof ApiError&&e.status===403)return rows;throw e;}
  const ids=rows.map(r=>r.id);
  const edges=await tx.taskDependency.findMany({where:{AND:[{OR:[{sourceTaskId:{in:ids}},{targetTaskId:{in:ids}}]},{sourceTask:read},{targetTask:read}]},select:{kind:true,sourceTaskId:true,targetTaskId:true,sourceTask:{select:{status:true}}}});
  const summaries=new Map(ids.map(id=>[id,{visibleTotal:0,visibleUnfinished:0}]));
  for(const e of edges){
    const source=summaries.get(e.sourceTaskId),target=summaries.get(e.targetTaskId);
    if(source)source.visibleTotal++;
    if(target){target.visibleTotal++;if(e.kind==="BLOCKS"&&e.sourceTask.status!=="COMPLETED")target.visibleUnfinished++;}
  }
  return rows.map(row=>({...row,dependencySummary:summaries.get(row.id)!}));
}

// TD7 uses a consistent read snapshot. Both endpoints are filtered before traversal.
export async function dependencyGraph(db:PrismaService,actorId:string,rawId:unknown){
  const id=validate(()=>uuid(rawId));
  return db.$transaction(async tx=>{
    await requireDependencyDatabase(tx);
    const read=await access(tx,actorId,"task.read");
    const root=await tx.task.findFirst({where:{AND:[{id},read]},select:{...taskSummary,projectId:true,startDate:true,dueDate:true}});
    if(!root)throw new ApiError("Task atau dependency tidak ditemukan atau tidak dapat diakses.",404);
    const select={...taskSummary,startDate:true,dueDate:true} satisfies Prisma.TaskSelect;
    const records=await tx.taskDependency.findMany({where:{AND:[{sourceTask:{AND:[{projectId:root.projectId},read]}},{targetTask:{AND:[{projectId:root.projectId},read]}}]},select:{id:true,kind:true,sourceTaskId:true,targetTaskId:true,sourceTask:{select},targetTask:{select}},orderBy:{id:"asc"},take:MAX_PROJECT_EDGES+1});
    try{return visibleComponent(root,records as GraphRecord[]);}catch(e){throw new ApiError(e instanceof Error?e.message:"Graph dependency tidak valid.",409);}
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:20000,maxWait:5000});
}
