import {AccessScope,Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {requireAutomationDatabase} from './automation-runtime';
import {uuid} from './automation-contract';
const required=['task.read','task.manage'];
const opts={isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:20000,maxWait:5000};
export function parseSetting(raw:unknown):{enabled:boolean;expectedRevision:number}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['enabled','expectedRevision'].includes(k)))throw new ApiError('Konfigurasi automation tidak valid.',400);
 const r=raw as Record<string,unknown>;
 if(typeof r.enabled!=='boolean'||typeof r.expectedRevision!=='number'||!Number.isSafeInteger(r.expectedRevision)||r.expectedRevision<0||r.expectedRevision>=2147483647)throw new ApiError('Konfigurasi atau revision tidak valid.',400);
 return {enabled:r.enabled,expectedRevision:r.expectedRevision};
}
export function projectScope(scopes:readonly (readonly string[])[]):'ALL'|'PROJECT'|null{
 let restricted=false;
 for(const list of scopes){if(list.includes('ALL'))continue;if(list.includes('TEAM')||!list.includes('PROJECT'))return null;restricted=true;}
 return restricted?'PROJECT':'ALL';
}
async function scope(tx:Prisma.TransactionClient,actor:string):Promise<Prisma.ProjectWhereInput>{
 const internal=await tx.user.findFirst({where:{id:actor,isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}},select:{id:true}});
 if(!internal)throw new ApiError('Akun internal aktif diperlukan.',403);
 const rows=await tx.userRole.findMany({where:{userId:actor,role:{isActive:true}},select:{role:{select:{permissions:{where:{permission:{code:{in:required}}},select:{scope:true,permission:{select:{code:true}}}}}}}});
 const mode=projectScope(required.map(code=>rows.flatMap(r=>r.role.permissions.filter(p=>p.permission.code===code).map(p=>p.scope))));
 if(!mode)throw new ApiError('Akses pengaturan automation ditolak.',403);
 return {...(mode===AccessScope.PROJECT?{projectManagerId:actor}:{}),...(process.env.NODE_ENV==='development'?{name:{startsWith:'TA QA '}}:{})};
}
const select={id:true,name:true,projectCode:true,automationSetting:{select:{enabled:true,revision:true,updatedAt:true}}} satisfies Prisma.ProjectSelect;
type ProjectRow=Prisma.ProjectGetPayload<{select:typeof select}>;
function present(row:ProjectRow){return {id:row.id,name:row.name,projectCode:row.projectCode,enabled:row.automationSetting?.enabled??false,revision:row.automationSetting?.revision??0,updatedAt:row.automationSetting?.updatedAt??null};}
export async function listAutomationProjects(db:PrismaService,actor:string,rawSearch:unknown,rawPage:unknown){
 if(rawSearch!==undefined&&(typeof rawSearch!=='string'||rawSearch.length>100))throw new ApiError('Pencarian tidak valid.',400);
 const page=rawPage===undefined?1:typeof rawPage==='string'&&/^\d{1,4}$/.test(rawPage)?Number(rawPage):0;
 if(page<1||page>1000)throw new ApiError('Pagination tidak valid.',400);
 const q=typeof rawSearch==='string'?rawSearch.trim():'';
 return db.$transaction(async tx=>{await requireAutomationDatabase(tx);const access=await scope(tx,actor);const where:Prisma.ProjectWhereInput={AND:[access,...(q?[{OR:[{name:{contains:q,mode:'insensitive' as const}},{projectCode:{contains:q,mode:'insensitive' as const}}]}]:[])]};
 const rows=await tx.project.findMany({where,select,orderBy:[{name:'asc'},{id:'asc'}],skip:(page-1)*25,take:26});return {rows:rows.slice(0,25).map(present),page,hasMore:rows.length>25};},opts);
}
export async function updateAutomationProject(db:PrismaService,actor:string,rawId:unknown,raw:unknown){
 let projectId:string;try{projectId=uuid(rawId);}catch{throw new ApiError('Project ID tidak valid.',400);}
 const input=parseSetting(raw);
 return db.$transaction(async tx=>{
  await requireAutomationDatabase(tx);
  // Scope before locking to avoid locking arbitrary inaccessible projects.
  const initialScope=await scope(tx,actor);
  if(!await tx.project.findFirst({where:{AND:[{id:projectId},initialScope]},select:{id:true}}))throw new ApiError('Project tidak ditemukan.',404);
  const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."Project" WHERE id=${projectId} FOR UPDATE`;
  if(!locked.length)throw new ApiError('Project tidak ditemukan.',404);
  const access=await scope(tx,actor);
  const prior=await tx.project.findFirst({where:{AND:[{id:projectId},access]},select});if(!prior)throw new ApiError('Project tidak ditemukan.',404);
  const before=present(prior);if(before.revision!==input.expectedRevision)throw new ApiError('Pengaturan berubah. Muat ulang.',409);
  if(before.enabled===input.enabled)return {...before,pausedRules:0,stoppedEvents:0};
  await tx.projectAutomationSetting.upsert({where:{projectId},create:{projectId,enabled:input.enabled,revision:1},update:{enabled:input.enabled,revision:{increment:1}}});
  // Both transitions clear stale pre-existing work, without deleting history.
  const rules=await tx.taskAutomationRule.updateMany({where:{projectId,status:'ACTIVE'},data:{status:'PAUSED',revision:{increment:1}}});
  const events=await tx.taskAutomationEvent.updateMany({where:{projectId,status:'PENDING'},data:{status:'FAILED',lastFailure:input.enabled?'PROJECT_ENABLED_RESET':'PROJECT_DISABLED',processedAt:new Date()}});
  await tx.auditLog.create({data:{userId:actor,action:'UPDATE',entity:'Project',entityId:projectId,details:{type:'TASK_AUTOMATION_PROJECT_SETTING',before:before.enabled,after:input.enabled,revision:before.revision+1,pausedRules:rules.count,stoppedEvents:events.count}}});
  const saved=await tx.project.findUniqueOrThrow({where:{id:projectId},select});return {...present(saved),pausedRules:rules.count,stoppedEvents:events.count};
 },opts);
}
