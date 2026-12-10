import {Router,type Request,type Response,type NextFunction} from 'express';
import {container} from 'tsyringe';
import {PrismaService} from '../../prisma/prisma.service';
import {requirePermissions} from '../../../middleware/permission.middleware';
import {ApiError} from '../../../utils/api-error';
import {listRules,ruleOptions,createRule,editRule,transitionRule,automationHistory,automationAvailability} from '../service/automation-rules';
import {listAutomationProjects,updateAutomationProject} from '../service/automation-project-settings';
export function registerTaskAutomationRoutes(router:Router){
 const auth=requirePermissions('task.read','task.manage');
 const handle=(status:number,fn:(db:PrismaService,actor:string,req:Request)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await fn(container.resolve(PrismaService),actor,req);res.status(status).json({success:true,data});}catch(e){next(e);}};
 router.get('/automation-projects',auth,handle(200,(db,a,r)=>listAutomationProjects(db,a,r.query.search,r.query.page)));
 router.patch('/automation-projects/:projectId',auth,handle(200,(db,a,r)=>updateAutomationProject(db,a,r.params.projectId,r.body)));
 router.get('/:id/automation-rules',auth,handle(200,(db,a,r)=>listRules(db,a,r.params.id)));
 router.get('/:id/automation-rules/availability',auth,handle(200,(db,a,r)=>automationAvailability(db,a,r.params.id)));
 router.get('/:id/automation-rules/history',auth,handle(200,(db,a,r)=>automationHistory(db,a,r.params.id,r.query.page)));
 router.get('/:id/automation-rules/options',auth,handle(200,(db,a,r)=>ruleOptions(db,a,r.params.id,r.query.search)));
 router.post('/:id/automation-rules',auth,handle(201,(db,a,r)=>createRule(db,a,r.params.id,r.body)));
 router.patch('/:id/automation-rules/:ruleId',auth,handle(200,(db,a,r)=>editRule(db,a,r.params.id,r.params.ruleId,r.body)));
 router.post('/:id/automation-rules/:ruleId/lifecycle',auth,handle(200,(db,a,r)=>transitionRule(db,a,r.params.id,r.params.ruleId,r.body)));
}
