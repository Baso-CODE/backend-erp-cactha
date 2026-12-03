import { isUUID } from "class-validator";
import { NextFunction, Request, Response } from "express";
import { injectable } from "tsyringe";
import { getStringParam } from "../../helpers/request.helper";
import { ApiError } from "../../utils/api-error";
import { QueryQuotationDTO } from "./dto/query-quotation.dto";
import { QuotationService } from "./quotation.service";

@injectable()
export class QuotationController {
  constructor(private readonly quotationService: QuotationService) {}

  getIdentitySettings = async (req: Request,res: Response,next: NextFunction): Promise<void> => {
    try { const actorId = (req as any).user.id;
      const data = await this.quotationService.getIdentitySettings(actorId,typeof req.query.search === "string" ? req.query.search : "");
      res.setHeader("Cache-Control","private, no-store"); res.status(200).json({success:true,data});
    } catch(error) { next(error); }
  };

  saveIdentitySettings = async (req: Request,res: Response,next: NextFunction): Promise<void> => {
    try { const actorId = (req as any).user.id;
      const data = await this.quotationService.saveIdentitySettings(actorId,req.body);
      res.setHeader("Cache-Control","private, no-store"); res.status(200).json({success:true,data});
    } catch(error) { next(error); }
  };

  saveOwnSignature = async (req: Request,res: Response,next: NextFunction): Promise<void> => {
    try { const actorId = (req as any).user.id;
      const data = await this.quotationService.saveOwnSignature(actorId,req.body);
      res.setHeader("Cache-Control","private, no-store"); res.status(200).json({success:true,data});
    } catch(error) { next(error); }
  };

  getDocumentIdentity = async (req: Request,res: Response,next: NextFunction): Promise<void> => {
    try { const actorId = (req as any).user.id; const id = getStringParam(req.params.id); if (!isUUID(id,"4")) throw new ApiError("Quotation ID tidak valid.",400);
      const data = await this.quotationService.getDocumentIdentity(id,actorId);
      res.setHeader("Cache-Control","private, no-store"); res.status(200).json({success:true,data});
    } catch(error) { next(error); }
  };

  issueQuotation = async (req: Request,res: Response,next: NextFunction): Promise<void> => {
    try { const actorId = (req as any).user.id; const id = getStringParam(req.params.id); if (!isUUID(id,"4")) throw new ApiError("Quotation ID tidak valid.",400);
      const data = await this.quotationService.issueQuotation(id,req.body,actorId);
      res.setHeader("Cache-Control","private, no-store"); res.status(200).json({success:true,data});
    } catch(error) { next(error); }
  };

  getAllQuotations = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = (req as any).user;
      const query = (req as any).validatedQuery as QueryQuotationDTO;

      const result = await this.quotationService.getAllQuotations(
        query,
        user.id,
      );

      res.status(200).json({
        success: true,
        message: "Daftar quotation berhasil diambil.",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  };

  getQuotationById = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = (req as any).user;
      const id = getStringParam(req.params.id);

      const quotation = await this.quotationService.getQuotationById(
        id,
        user.id,
      );

      res.status(200).json({
        success: true,
        data: quotation,
      });
    } catch (error) {
      next(error);
    }
  };

  createPricedQuotation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.quotationService.createPricedQuotation(req.body, (req as any).user.id);
      res.status(201).json({ success: true, message: "Quotation berhasil dibuat.", data });
    } catch (error) { next(error); }
  };

  createQuotation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = (req as any).user;

      const quotation = await this.quotationService.createQuotation(
        req.body,
        user.id,
      );

      res.status(201).json({
        success: true,
        message: "Quotation berhasil dibuat.",
        data: quotation,
      });
    } catch (error) {
      next(error);
    }
  };

  updateQuotation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = (req as any).user;
      const id = getStringParam(req.params.id);

      const quotation = await this.quotationService.updateQuotation(
        id,
        req.body,
        user.id,
      );

      res.status(200).json({
        success: true,
        message: "Quotation berhasil diperbarui.",
        data: quotation,
      });
    } catch (error) {
      next(error);
    }
  };

  savePricing = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = getStringParam(req.params.id);
      if (!isUUID(id, "4")) throw new ApiError("Quotation ID tidak valid.", 400);
      const data = await this.quotationService.savePricing(id, req.body, (req as any).user.id);
      res.status(200).json({ success: true, message: "Pricing quotation berhasil disimpan.", data });
    } catch (error) { next(error); }
  };

  approvePricing = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = getStringParam(req.params.id);
      if (!isUUID(id, "4")) throw new ApiError("Quotation ID tidak valid.", 400);
      const data = await this.quotationService.approvePricing(id, req.body, (req as any).user.id);
      res.status(200).json({ success: true, message: "Pricing quotation berhasil disetujui.", data });
    } catch (error) { next(error); }
  };

  deleteQuotation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = (req as any).user;
      const id = getStringParam(req.params.id);

      const result = await this.quotationService.deleteQuotation(id, user.id);

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      next(error);
    }
  };

  getCreateServiceOptions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const leadId = getStringParam(req.params.leadId);

      if (!isUUID(leadId, "4")) {
        throw new ApiError("Lead ID tidak valid.", 400);
      }

      const data = await this.quotationService.getCreateServiceOptions(
        leadId,
        (req as any).user.id,
      );

      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getEditServiceOptions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const id = getStringParam(req.params.id);

      if (!isUUID(id, "4")) {
        throw new ApiError("Quotation ID tidak valid.", 400);
      }

      const data = await this.quotationService.getEditServiceOptions(
        id,
        (req as any).user.id,
      );

      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };
}
