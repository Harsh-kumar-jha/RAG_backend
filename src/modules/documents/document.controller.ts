import { Request, Response, NextFunction } from "express";
import { documentService } from "./document.service";
import { logger } from "../../shared/config";
import { UploadDocumentSchema, ListDocumentsQuerySchema } from "./document.validation";

export class DocumentController {
  async upload(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) {
        res.status(400).json({ status: false, message: "No file uploaded" });
        return;
      }

      // Validate request body with Zod
      const validationResult = UploadDocumentSchema.safeParse(req.body);
      if (!validationResult.success) {
        res.status(400).json({
          status: false,
          message: "Validation error",
          errors: validationResult.error.flatten(),
        });
        return;
      }

      const document = await documentService.uploadDocument(req.file, validationResult.data);

      res.status(201).json({
        status: true,
        message: "Document uploaded. Indexing started in background.",
        data: document,
      });
    } catch (error: any) {
      logger.error("Upload error:", error.message);
      next(error);
    }
  }

  async uploadBulk(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files?.length) {
        res.status(400).json({ status: false, message: "No files uploaded" });
        return;
      }

      const validationResult = UploadDocumentSchema.safeParse(req.body);
      if (!validationResult.success) {
        res.status(400).json({
          status: false,
          message: "Validation error",
          errors: validationResult.error.flatten(),
        });
        return;
      }

      const documents = await documentService.uploadDocuments(files, validationResult.data);

      res.status(201).json({
        status: true,
        message: `${ documents.length } documents uploaded. Indexing started in background.`,
        data: documents,
      });
    } catch (error: any) {
      logger.error("Bulk upload error:", error.message);
      next(error);
    }
  }

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Validate query parameters with Zod
      const validationResult = ListDocumentsQuerySchema.safeParse(req.query);
      if (!validationResult.success) {
        res.status(400).json({
          status: false,
          message: "Validation error",
          errors: validationResult.error.flatten(),
        });
        return;
      }

      const { status, documentType, tags, search, page, limit } = validationResult.data;

      const result = await documentService.listDocuments({
        status,
        documentType,
        tags: typeof tags === 'string' ? tags.split(",").map((t) => t.trim()) : undefined,
        search,
        page,
        limit,
      });

      res.json({ status: true, data: result });
    } catch (error: any) {
      next(error);
    }
  }

  async getOne(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const doc = await documentService.getDocument(req.params.id as string);
      if (!doc) {
        res.status(404).json({ status: false, message: "Document not found" });
        return;
      }
      res.json({ status: true, data: doc });
    } catch (error: any) {
      next(error);
    }
  }

  async reIndex(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const documentId = req.params.id as string;

      // Check if document exists
      const doc = await documentService.getDocument(documentId);
      if (!doc) {
        res.status(404).json({ status: false, message: "Document not found" });
        return;
      }

      // Kick off re-indexing in background
      documentService.reIndexDocument(documentId).catch((err) => {
        logger.error(`Re-index failed for ${ documentId }:`, err.message);
      });

      res.json({
        status: true,
        message: "Re-indexing started",
        data: { documentId, previousStatus: doc.status }
      });
    } catch (error: any) {
      next(error);
    }
  }

  async versions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const versions = await documentService.getVersionHistory(req.params.id as string);
      res.json({ status: true, data: versions });
    } catch (error: any) {
      next(error);
    }
  }

  async latestVersion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const latest = await documentService.getLatestVersion(req.params.id as string);
      res.json({ status: true, data: latest });
    } catch (error: any) {
      next(error);
    }
  }

  async restoreVersion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restored = await documentService.restoreVersion(req.params.id as string);
      res.json({
        status: true,
        message: "Document version restored",
        data: restored,
      });
    } catch (error: any) {
      next(error);
    }
  }

  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await documentService.deleteDocument(req.params.id as string);
      res.json({ status: true, message: "Document deleted successfully" });
    } catch (error: any) {
      next(error);
    }
  }

  async stats(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await documentService.getStats();
      res.json({ status: true, data });
    } catch (error: any) {
      next(error);
    }
  }
}

export const documentController = new DocumentController();
