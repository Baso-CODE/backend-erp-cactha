import { taskAssignedTo, taskAssignmentWithUserSelect } from './task-assignment-scope';
import {AccessScope,Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {dependencyDatabaseReady} from './dependency-status-guard';
import {parseTimelineQuery,PAGE_SIZE,MAX_EDGES} from './timeline-contract';
import {clientReadWhere,taskClientFilter} from './task-client-filter';
import {attachTaskUnreadCounts,taskUnreadOnlyWhere,TaskUnreadLimitError} from '../../notification/task-notification-read';
// Mirror the existing live task-read scope precedence. No reliance on token scope claims.
export async function timelineReadScope(tx:Prisma.TransactionClient,actorId:string,permission="task.read"):Promise<Prisma.TaskWhereInput>{
 const actor=await tx.user.findFirst({where:{id:actorId,isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}},select:{id:true}});
 if(!actor)throw new ApiError('Akun internal aktif diperlukan.',403);
 const roles=await tx.userRole.findMany({where:{userId:actorId,role:{isActive:true,permissions:{some:{permission:{code:permission}}}}},select:{role:{select:{permissions:{where:{permission:{code:permission}},select:{scope:true}}}}}});
 const scopes=roles.flatMap(r=>r.role.permissions.map(p=>p.scope));
 if(scopes.includes(AccessScope.ALL))return {};
 if(scopes.includes(AccessScope.TEAM)){const teams=await tx.teamMember.findMany({where:{userId:actorId,team:{isActive:true}},select:{team:{select:{members:{select:{userId:true}}}}}});return taskAssignedTo(teams.flatMap(t=>t.team.members.map(m=>m.userId)));}
 if(scopes.includes(AccessScope.PROJECT))return {project:{projectManagerId:actorId}};
 if(scopes.includes(AccessScope.CLIENT)||!scopes.includes(AccessScope.OWN))throw new ApiError('Akses timeline tidak tersedia.',403);
 return taskAssignedTo([actorId]);
}
export async function readTaskTimeline(db:PrismaService,actorId:string,raw:unknown){
 let q:ReturnType<typeof parseTimelineQuery>;try{q=parseTimelineQuery(raw);}catch(e){throw new ApiError(e instanceof Error?e.message:'Query timeline tidak valid.',400);}
 return db.$transaction(async tx=>{
  const scope=await timelineReadScope(tx,actorId);
  let clientFilter:Prisma.TaskWhereInput|undefined;
  if(q.clientId){
   const roles=await tx.userRole.findMany({where:{userId:actorId,role:{isActive:true,permissions:{some:{permission:{code:'client.read'}}}}},select:{role:{select:{permissions:{where:{permission:{code:'client.read'}},select:{scope:true}}}}}});
   const scopes=roles.flatMap(r=>r.role.permissions.map(p=>p.scope));
   const clientScope=[AccessScope.ALL,AccessScope.TEAM,AccessScope.PROJECT,AccessScope.CLIENT,AccessScope.OWN].find(x=>scopes.includes(x));
   if(!clientScope)throw new ApiError('Permission client.read diperlukan.',403);
   const teams=clientScope===AccessScope.TEAM?await tx.teamMember.findMany({where:{userId:actorId,team:{isActive:true}},select:{team:{select:{members:{select:{userId:true}}}}}}):[];
   clientFilter=taskClientFilter(q.clientId,clientReadWhere(clientScope,actorId,[...new Set(teams.flatMap(t=>t.team.members.map(m=>m.userId)))]));
  }
  // Include range overlap and individual endpoints so partial/legacy invalid dates are visible, not silently invented.
  const range={gte:q.startAt,lt:q.endExclusive};
  const dates:Prisma.TaskWhereInput=q.mode==='unscheduled'?{startDate:null,dueDate:null}:{OR:[{startDate:range},{dueDate:range},{startDate:{lt:q.startAt},dueDate:{gte:q.endExclusive}}]};
  let unreadFilter:Prisma.TaskWhereInput|undefined;
  if(q.unreadOnly){try{unreadFilter=await taskUnreadOnlyWhere(tx,actorId);}catch(e){if(e instanceof TaskUnreadLimitError)throw new ApiError(e.message,422);throw e;}}
  const where:Prisma.TaskWhereInput={AND:[scope,dates,...(unreadFilter?[unreadFilter]:[]),...(clientFilter?[clientFilter]:[]),...(q.assigneeId?[taskAssignedTo([q.assigneeId])]:[]),...(q.priority?[{priority:q.priority}]:[]),...(q.projectId?[{projectId:q.projectId}]:[]),...(q.status?[{status:q.status}]:[]),...(q.cursor?[{id:{gt:q.cursor}}]:[]),...(q.search?[{OR:[{title:{contains:q.search,mode:'insensitive' as const}},{taskCode:{contains:q.search,mode:'insensitive' as const}}]}]:[])]};
  const found=await tx.task.findMany({where,select:{id:true,taskCode:true,title:true,status:true,priority:true,updatedAt:true,startDate:true,dueDate:true,projectId:true,project:{select:{id:true,name:true,projectCode:true}},assignments:taskAssignmentWithUserSelect,assignee:{select:{id:true,name:true}}},orderBy:{id:'asc'},take:PAGE_SIZE+1});
  const hasMore=found.length>PAGE_SIZE,rows=found.slice(0,PAGE_SIZE),ids=rows.map(r=>r.id),projects=new Map(rows.map(r=>[r.id,r.projectId]));
  let writable:Prisma.TaskWhereInput|null=null;try{writable=await timelineReadScope(tx,actorId,"task.update");}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}
  const editable=new Set(writable&&ids.length?(await tx.task.findMany({where:{AND:[scope,writable,{id:{in:ids},status:{not:"COMPLETED"}}]},select:{id:true}})).map(t=>t.id):[]);
  const dependenciesAvailable=await dependencyDatabaseReady(tx);
  // Both endpoints must be in this exact authorized page; no hidden edges, identities, or counts.
  const edges=dependenciesAvailable&&ids.length?await tx.taskDependency.findMany({where:{AND:[{sourceTaskId:{in:ids},targetTaskId:{in:ids},kind:{in:['BLOCKS','RELATED']}},{sourceTask:scope},{targetTask:scope}]},select:{id:true,kind:true,sourceTaskId:true,targetTaskId:true},orderBy:{id:'asc'},take:MAX_EDGES+1}):[];
  const edgesTruncated=edges.length>MAX_EDGES;
  return {unreadOnly:q.unreadOnly===true,rows:await attachTaskUnreadCounts(tx,actorId,rows.map(t=>({...t,canSchedule:editable.has(t.id)}))),edges:edges.slice(0,MAX_EDGES).filter(e=>projects.has(e.sourceTaskId)&&projects.get(e.sourceTaskId)===projects.get(e.targetTaskId)),dependenciesAvailable,edgesTruncated,nextCursor:hasMore?rows[rows.length-1].id:null};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:10000,maxWait:5000});
}
