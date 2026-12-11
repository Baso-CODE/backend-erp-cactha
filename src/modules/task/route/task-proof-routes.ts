import {Router,type Request,type Response,type NextFunction} from 'express';
import multer from 'multer';
import {container} from 'tsyringe';
import {PrismaService} from '../../prisma/prisma.service';
import {ClientNotificationEventService} from '../../client-portal/services/client-notification-event.service';
import {requirePermissions} from '../../../middleware/permission.middleware';
import {ApiError} from '../../../utils/api-error';
import {listProofs,submitProof,decideProof,readProofAsset,listAnnotations,addAnnotation,resolveAnnotation,sendProofToClient,listProofReviewers,assignProofReviewer} from '../service/task-proof-review';
import {MAX_FILE_BYTES,multipartSubmission} from '../service/proof-asset-contract';
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_FILE_BYTES,files:1,fields:2,fieldSize:16000,parts:4}}).single('file');
const multipart=(req:Request,res:Response,next:NextFunction)=>upload(req,res,e=>e?next(new ApiError('Upload file proof gagal atau melebihi batas.',400)):next());
export function registerTaskProofRoutes(router:Router){
 const handle=(status:number,fn:(db:PrismaService,actor:string,req:Request)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await fn(container.resolve(PrismaService),actor,req);res.status(status).json({success:true,data});}catch(e){next(e);}};
 router.post('/:id/proofs/handoff',requirePermissions('task.read','task.manage','project.update'),handle(201,(db,actor,req)=>sendProofToClient(db,container.resolve(ClientNotificationEventService),actor,req.params.id,req.body)));
 router.get('/:id/proofs/reviewers',requirePermissions('task.read','task.manage'),handle(200,(db,actor,req)=>listProofReviewers(db,actor,req.params.id)));
 router.patch('/:id/proofs/reviewer',requirePermissions('task.read','task.manage'),handle(200,(db,actor,req)=>assignProofReviewer(db,actor,req.params.id,req.body)));
 router.get('/:id/proofs',requirePermissions('task.read'),handle(200,(db,actor,req)=>listProofs(db,actor,req.params.id,req.query)));
 router.post('/:id/proofs',requirePermissions('task.read','task.update'),handle(201,(db,actor,req)=>submitProof(db,actor,req.params.id,req.body)));
 router.post('/:id/proofs/file',requirePermissions('task.read','task.update'),multipart,handle(201,(db,actor,req)=>{if(!req.file)throw new ApiError('File wajib diisi.',400);let input:ReturnType<typeof multipartSubmission>;try{input=multipartSubmission(req.body);}catch(e){throw new ApiError(e instanceof Error?e.message:'Submission tidak valid.',400);}return submitProof(db,actor,req.params.id,input,req.file);}));
 router.patch('/:id/proofs/decision',requirePermissions('task.read'),handle(200,(db,actor,req)=>decideProof(db,actor,req.params.id,req.body)));
 router.get('/:id/proofs/:version/asset',requirePermissions('task.read'),handle(200,(db,actor,req)=>readProofAsset(db,actor,req.params.id,req.params.version)));
 router.get('/:id/proofs/:version/annotations',requirePermissions('task.read'),handle(200,(db,actor,req)=>listAnnotations(db,actor,req.params.id,req.params.version)));
 router.post('/:id/proofs/:version/annotations',requirePermissions('task.read','task.manage'),handle(201,(db,actor,req)=>addAnnotation(db,actor,req.params.id,req.params.version,req.body)));
 router.patch('/:id/proofs/:version/annotations/:annotationId',requirePermissions('task.read','task.manage'),handle(200,(db,actor,req)=>resolveAnnotation(db,actor,req.params.id,req.params.version,req.params.annotationId,req.body)));
}
