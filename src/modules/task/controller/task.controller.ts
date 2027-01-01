import { NextFunction, Request, Response } from "express";
import { inject, injectable } from "tsyringe";

import { getStringParam } from "../../../helpers/request.helper";
import { CreateTaskDTO } from "../dto/create-task.dto";
import { MoveTaskDTO } from "../dto/move-task.dto";
import { QueryTaskActivityDTO } from "../dto/query-task-activity.dto";
import { QueryTaskDTO } from "../dto/query-task.dto";
import { parseBulkTaskRequest } from "../dto/bulk-task-request";
import { UpdateTaskDTO } from "../dto/update-task.dto";
import { TaskService } from "../service/task.service";

@injectable()
export class TaskController {
  constructor(
    @inject(TaskService)
    private readonly taskService: TaskService,
  ) {}

  bulk = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const request = parseBulkTaskRequest(req.body);
      const data = await this.taskService.bulk(actorId, request);
      return res.status(200).json({
        success: true,
        message: "Bulk action selesai diproses. Periksa hasil setiap task.",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  getOverview = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;

      const data = await this.taskService.getOverview(actorId);
      res.setHeader("Cache-Control", "private, no-store");

      return res.status(200).json({
        success: true,
        message: "Task overview berhasil diambil.",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  getClientOptions = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const data = await this.taskService.getClientOptions(actorId);
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ success: true, message: "Pilihan klien berhasil diambil", data });
    } catch (error) { next(error); }
  };

  getTaskTemplates = async (req:Request,res:Response,next:NextFunction)=>{
    try{const data=await this.taskService.getTaskTemplates((req as any).user.id);res.setHeader("Cache-Control","private, no-store");return res.json({success:true,data});}catch(error){next(error);}
  };
  getTaskTemplate = async (req:Request,res:Response,next:NextFunction)=>{
    try{const data=await this.taskService.getTaskTemplate((req as any).user.id,getStringParam(req.params.templateId));res.setHeader("Cache-Control","private, no-store");return res.json({success:true,data});}catch(error){next(error);}
  };
  createTaskTemplate = async (req:Request,res:Response,next:NextFunction)=>{
    try{const data=await this.taskService.saveTaskTemplate((req as any).user.id,req.body);return res.status(201).json({success:true,data});}catch(error){next(error);}
  };
  updateTaskTemplate = async (req:Request,res:Response,next:NextFunction)=>{
    try{const data=await this.taskService.saveTaskTemplate((req as any).user.id,req.body,getStringParam(req.params.templateId));return res.json({success:true,data});}catch(error){next(error);}
  };
  getSavedViews = async (req: Request, res: Response, next: NextFunction) => {
    try { const data=await this.taskService.getSavedViews((req as any).user.id);res.setHeader("Cache-Control","private, no-store");return res.json({success:true,data}); } catch(error){next(error);}
  };
  createSavedView = async (req: Request, res: Response, next: NextFunction) => {
    try { const data=await this.taskService.saveSavedView((req as any).user.id,req.body);return res.status(201).json({success:true,data}); } catch(error){next(error);}
  };
  updateSavedView = async (req: Request, res: Response, next: NextFunction) => {
    try { const data=await this.taskService.saveSavedView((req as any).user.id,req.body,getStringParam(req.params.viewId));return res.json({success:true,data}); } catch(error){next(error);}
  };
  deleteSavedView = async (req: Request, res: Response, next: NextFunction) => {
    try { const data=await this.taskService.deleteSavedView((req as any).user.id,getStringParam(req.params.viewId),req.body);return res.json({success:true,data}); } catch(error){next(error);}
  };

  getCustomFieldCatalog = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.getCustomFieldCatalog((req as any).user.id); res.setHeader("Cache-Control", "private, no-store"); return res.json({success:true,data}); } catch(error) {next(error);}
  };
  createCustomField = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.saveCustomField((req as any).user.id,req.body); return res.status(201).json({success:true,data}); } catch(error) {next(error);}
  };
  updateCustomField = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.saveCustomField((req as any).user.id,req.body,getStringParam(req.params.fieldId)); return res.json({success:true,data}); } catch(error) {next(error);}
  };
  getTaskCustomFields = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.getTaskCustomFields(getStringParam(req.params.id),(req as any).user.id); res.setHeader("Cache-Control", "private, no-store"); return res.json({success:true,data}); } catch(error) {next(error);}
  };
  getCustomFieldPeople = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.getCustomFieldPeople(getStringParam(req.params.id),(req as any).user.id,req.query.q); res.setHeader("Cache-Control", "private, no-store"); return res.json({success:true,data}); } catch(error) {next(error);}
  };
  saveTaskCustomFields = async (req: Request, res: Response, next: NextFunction) => {
    try { const data = await this.taskService.saveTaskCustomFields(getStringParam(req.params.id),(req as any).user.id,req.body); return res.json({success:true,data}); } catch(error) {next(error);}
  };

  getAll = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const query = (req as any).validatedQuery as QueryTaskDTO;

      const result = await this.taskService.getAll(actorId, query);
      res.setHeader("Cache-Control", "private, no-store");

      return res.status(200).json({
        success: true,
        message: "Task berhasil diambil",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const id = getStringParam(req.params.id);

      const data = await this.taskService.getById(id, actorId);
      res.setHeader("Cache-Control", "private, no-store");

      return res.status(200).json({
        success: true,
        message: "Detail task berhasil diambil",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  markNotificationSnapshotRead = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const id = getStringParam(req.params.id);
      const data = await this.taskService.markNotificationSnapshotRead(id, actorId, req.body);
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  duplicate = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data=await this.taskService.duplicate((req as any).user.id,getStringParam(req.params.id),req.body);
      return res.status(201).json({success:true,message:"Task berhasil diduplikasi",data});
    } catch(error){next(error);}
  };

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const dto = req.body as CreateTaskDTO;

      const data = await this.taskService.create(actorId, dto);

      return res.status(201).json({
        success: true,
        message: "Task berhasil dibuat",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const id = getStringParam(req.params.id);
      const dto = req.body as UpdateTaskDTO;

      const data = await this.taskService.update(id, actorId, dto);

      return res.status(200).json({
        success: true,
        message: "Task berhasil diperbarui",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  move = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const id = getStringParam(req.params.id);
      const dto = req.body as MoveTaskDTO;

      const data = await this.taskService.move(id, actorId, dto);

      return res.status(200).json({
        success: true,
        message: "Posisi task berhasil diperbarui",
        data,
      });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;
      const id = getStringParam(req.params.id);

      const result = await this.taskService.delete(id, actorId);

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      next(error);
    }
  };

  getActivity = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorId = (req as any).user.id;

      const id = getStringParam(req.params.id);

      const query = (req as any).validatedQuery as QueryTaskActivityDTO;

      const result = await this.taskService.getActivity(
        id,
        actorId,
        query.page,
        query.limit,
      );

      return res.status(200).json({
        success: true,
        message: "Activity task berhasil diambil",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  };
}
