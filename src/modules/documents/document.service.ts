import path from "path";
import fs from "fs";
import { createHash } from "crypto";
import { DocumentModel, IDocument } from "./document.model";
import mongoose from "mongoose";
import { DocumentStatus, DocumentType, UploadDocumentBody } from "./document.interface";
import { logger } from "../../shared/config";
import { chunkDocuments, extractTextFromFile } from "../../shared/utils";
import { embeddingService } from "../embeddings/embedding.service";
import { cacheService } from "../cache";

// Define Multer File type since it's not directly exported
interface MulterFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  destination: string;
  filename: string;
  path: string;
  buffer: Buffer;
}

const formatDocumentError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.stack || error.message;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

export class DocumentService {
  private readonly activeStatuses: DocumentStatus[] = ["uploaded", "processing", "extracting", "chunking", "embedding"];
  private indexingQueue: Promise<void> = Promise.resolve();

  private calculateFileHash(filePath: string): string {
    const hash = createHash("sha256");
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex");
  }

  private removeUploadedFile(filePath: string): void {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  private enqueueIndexing(documentId: string): void {
    this.indexingQueue = this.indexingQueue
      .catch(() => undefined)
      .then(() => this.indexDocument(documentId))
      .catch((err) => {
        logger.error(`Background indexing failed for ${ documentId }: ${ formatDocumentError(err) }`);
      });
  }

  private parseMetadata(body: UploadDocumentBody): Record<string, any> {
    const customMetadata =
      typeof body.metadata === "string" && body.metadata.trim()
        ? JSON.parse(body.metadata)
        : typeof body.metadata === "object" && body.metadata
          ? body.metadata
          : {};

    const hsnCodes = body.hsnCodes
      ? body.hsnCodes.split(",").map((code) => code.trim()).filter(Boolean)
      : [];

    return {
      ...customMetadata,
      sourceOwner: body.sourceOwner,
      jurisdiction: body.jurisdiction,
      documentDate: body.documentDate,
      effectiveFrom: body.effectiveFrom,
      hsnCodes,
      confidentiality: body.confidentiality || "confidential",
      reviewStatus: body.reviewStatus || "pending",
      trustScore: body.trustScore ? Number(body.trustScore) : undefined,
    };
  }

  // ─── Upload and kick off indexing ──────────────────────────────────────────

  async uploadDocument(
    file: MulterFile,
    body: UploadDocumentBody
  ): Promise<IDocument> {
    const contentHash = this.calculateFileHash(file.path);
    const duplicate = await DocumentModel.findOne({ contentHash });

    if (duplicate) {
      this.removeUploadedFile(file.path);
      logger.info(`Duplicate upload detected for ${ file.originalname }; returning existing document ${ duplicate._id }`);
      return duplicate;
    }

    const tags = body.tags
      ? body.tags.split(",").map((t) => t.trim()).filter(Boolean)
      : [];
    const metadata = this.parseMetadata(body);
    const previousVersion = body.previousVersionId
      ? await DocumentModel.findById(body.previousVersionId)
      : null;

    if (body.previousVersionId && !previousVersion) {
      this.removeUploadedFile(file.path);
      throw new Error(`Previous version not found: ${ body.previousVersionId }`);
    }

    const documentGroupId = previousVersion?.documentGroupId || previousVersion?._id.toString() || new mongoose.Types.ObjectId().toString();
    const version = previousVersion ? previousVersion.version + 1 : 1;

    const doc = await DocumentModel.create({
      name: file.originalname,
      originalName: file.originalname,
      filePath: file.path,
      mimeType: file.mimetype,
      fileSize: file.size,
      contentHash,
      documentGroupId,
      version,
      previousVersionId: previousVersion?._id,
      latestVersionFlag: true,
      documentType: body.documentType as DocumentType,
      tags,
      description: body.description,
      sourceOwner: metadata.sourceOwner,
      jurisdiction: metadata.jurisdiction,
      documentDate: metadata.documentDate ? new Date(metadata.documentDate) : undefined,
      effectiveFrom: metadata.effectiveFrom ? new Date(metadata.effectiveFrom) : undefined,
      hsnCodes: metadata.hsnCodes,
      confidentiality: metadata.confidentiality,
      reviewStatus: metadata.reviewStatus,
      metadata: {
        ...metadata,
        normalizedName: file.originalname.trim().toLowerCase(),
        normalizedMimeType: file.mimetype.toLowerCase(),
      },
      status: "uploaded",
    });

    // Queue indexing so bulk uploads do not overload Ollama or Qdrant.
    if (previousVersion) {
      await DocumentModel.updateMany(
        { documentGroupId, _id: { $ne: doc._id } },
        { latestVersionFlag: false }
      );
    }

    this.enqueueIndexing(doc._id.toString());

    return doc;
  }

  async uploadDocuments(files: MulterFile[], body: UploadDocumentBody): Promise<IDocument[]> {
    const documents: IDocument[] = [];

    for (const file of files) {
      documents.push(await this.uploadDocument(file, body));
    }

    return documents;
  }

  // ─── Full indexing pipeline ────────────────────────────────────────────────

  async resumePendingIndexing(): Promise<void> {
    const pendingDocuments = await DocumentModel.find({
      status: { $in: this.activeStatuses },
    }).sort({ uploadedAt: 1 });

    if (!pendingDocuments.length) {
      return;
    }

    logger.info(`Found ${ pendingDocuments.length } pending document(s) to recover`);

    for (const doc of pendingDocuments) {
      const documentId = doc._id.toString();

      if (!doc.filePath || !fs.existsSync(doc.filePath)) {
        await DocumentModel.findByIdAndUpdate(documentId, {
          status: "failed",
          errorMessage: `Uploaded file not found on backend disk: ${ doc.filePath || "missing path" }`,
        });
        logger.warn(`Marked pending document as failed because file is missing: ${ doc.name } (${ documentId })`);
        continue;
      }

      this.enqueueIndexing(documentId);
    }
  }

  async indexDocument(documentId: string): Promise<void> {
    const doc = await DocumentModel.findById(documentId);
    if (!doc) throw new Error(`Document not found: ${ documentId }`);

    try {
      await DocumentModel.findByIdAndUpdate(
        documentId,
        {
          $set: { status: "extracting" },
          $unset: { errorMessage: "" },
        }
      );

      logger.info(`Starting indexing for: ${ doc.name } (${ documentId })`);

      // 1. Extract text and chunk
      const extractedDocuments = await extractTextFromFile(doc.filePath, doc.mimeType);
      await DocumentModel.findByIdAndUpdate(documentId, { status: "chunking" });
      const chunks = await chunkDocuments(extractedDocuments);

      if (!chunks.length) {
        throw new Error("No extractable text chunks were produced from this document");
      }

      await DocumentModel.findByIdAndUpdate(documentId, {
        totalChunks: chunks.length,
      });

      // 2. Embed and store in Qdrant
      await DocumentModel.findByIdAndUpdate(documentId, { status: "embedding" });
      const indexed = await embeddingService.indexDocumentChunks(
        documentId,
        doc.name,
        doc.documentType,
        doc.tags,
        chunks,
        {
          documentDate: doc.documentDate,
          effectiveFrom: doc.effectiveFrom,
          version: doc.version,
          trustScore: Number(doc.metadata?.trustScore || 0.8),
        },
        async (done: number, total: number) => {
          // Update status every 100 chunks or on completion to reduce DB writes
          if (done % 100 === 0 || done === total) {
            await DocumentModel.findByIdAndUpdate(documentId, {
              indexedChunks: done,
            }).catch(err => logger.error("Failed to update indexing progress:", err.message));
          }
        }
      );

      // 3. Mark complete
      await DocumentModel.findByIdAndUpdate(documentId, {
        status: "indexed",
        totalChunks: chunks.length,
        indexedChunks: indexed,
        indexedAt: new Date(),
      });
      cacheService.deleteByPrefix("retrieval:");

      logger.info(`Successfully indexed ${ indexed } chunks for: ${ doc.name }`);
    } catch (error: any) {
      logger.error(`Indexing failed for ${ documentId }: ${ formatDocumentError(error) }`);
      await DocumentModel.findByIdAndUpdate(documentId, {
        status: "failed",
        errorMessage: error?.message || formatDocumentError(error),
      }).catch(err => logger.error("Failed to update error status:", err.message));
    }
  }

  // ─── Re-index an existing document ─────────────────────────────────────────

  async reIndexDocument(documentId: string): Promise<void> {
    try {
      const doc = await DocumentModel.findById(documentId);
      if (!doc) throw new Error(`Document not found: ${ documentId }`);

      logger.info(`Starting re-index for: ${ doc.name } (${ documentId })`);

      // Delete existing vectors first
      await embeddingService.deleteDocumentVectors(documentId);
      logger.debug(`Deleted existing vectors for document: ${ documentId }`);

      // Reset status and re-index
      await DocumentModel.findByIdAndUpdate(
        documentId,
        {
          $set: {
            status: "processing",
            indexedChunks: 0,
          },
          $unset: { errorMessage: "" },
        }
      );

      await this.indexDocument(documentId);

      logger.info(`Re-indexing completed for: ${ doc.name }`);
    } catch (error: any) {
      logger.error(`Re-indexing failed for ${ documentId }: ${ formatDocumentError(error) }`);
      await DocumentModel.findByIdAndUpdate(documentId, {
        status: "failed",
        errorMessage: `Re-index failed: ${ error?.message || formatDocumentError(error) }`,
      }).catch((err) => logger.error("Failed to update document status:", err.message));
      throw error;
    }
  }

  // ─── List documents ─────────────────────────────────────────────────────────

  async listDocuments(filters: {
    status?: string;
    documentType?: string;
    tags?: string[];
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const { page = 1, limit = 20, status, documentType, tags, search } = filters;
    const query: Record<string, any> = {};

    if (status) query.status = status;
    if (documentType) query.documentType = documentType;
    if (tags?.length) query.tags = { $in: tags };
    if (search) query.name = { $regex: search, $options: "i" };

    const [documents, total] = await Promise.all([
      DocumentModel.find(query)
        .sort({ uploadedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      DocumentModel.countDocuments(query),
    ]);

    return {
      documents,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  // ─── Get single document ────────────────────────────────────────────────────

  async getDocument(documentId: string): Promise<IDocument | null> {
    return DocumentModel.findById(documentId);
  }

  async getVersionHistory(documentId: string): Promise<IDocument[]> {
    const doc = await DocumentModel.findById(documentId);
    if (!doc) throw new Error("Document not found");

    return DocumentModel.find({ documentGroupId: doc.documentGroupId || doc._id.toString() })
      .sort({ version: -1 });
  }

  async getLatestVersion(documentId: string): Promise<IDocument | null> {
    const doc = await DocumentModel.findById(documentId);
    if (!doc) throw new Error("Document not found");

    return DocumentModel.findOne({
      documentGroupId: doc.documentGroupId || doc._id.toString(),
      latestVersionFlag: true,
    });
  }

  async restoreVersion(documentId: string): Promise<IDocument> {
    const doc = await DocumentModel.findById(documentId);
    if (!doc) throw new Error("Document not found");

    await DocumentModel.updateMany(
      { documentGroupId: doc.documentGroupId || doc._id.toString() },
      { latestVersionFlag: false }
    );

    const restored = await DocumentModel.findByIdAndUpdate(
      documentId,
      { latestVersionFlag: true },
      { new: true }
    );

    if (!restored) throw new Error("Document not found");
    return restored;
  }

  // ─── Delete document ────────────────────────────────────────────────────────

  async deleteDocument(documentId: string): Promise<void> {
    const doc = await DocumentModel.findById(documentId);
    if (!doc) throw new Error("Document not found");

    // Remove vectors from Qdrant
    await embeddingService.deleteDocumentVectors(documentId);
    cacheService.deleteByPrefix("retrieval:");

    // Remove file from disk
    if (doc.filePath && fs.existsSync(doc.filePath)) {
      fs.unlinkSync(doc.filePath);
    }

    await DocumentModel.findByIdAndDelete(documentId);
    logger.info(`Deleted document: ${ doc.name } (${ documentId })`);
  }

  async getStats() {
    const [stats, byType, totals] = await Promise.all([
      DocumentModel.aggregate([
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ]),
      DocumentModel.aggregate([
        { $group: { _id: "$documentType", count: { $sum: 1 } } },
      ]),
      DocumentModel.aggregate([
        {
          $group: {
            _id: null,
            totalDocuments: { $sum: 1 },
            totalSize: { $sum: "$fileSize" },
            totalChunks: { $sum: "$totalChunks" },
            indexedChunks: { $sum: "$indexedChunks" },
            lastIndexedAt: { $max: "$indexedAt" },
          },
        },
      ]),
    ]);

    return {
      totalDocuments: totals[0]?.totalDocuments || 0,
      byStatus: Object.fromEntries(stats.map((s) => [s._id, s.count])),
      byType: Object.fromEntries(byType.map((s) => [s._id, s.count])),
      totalSize: totals[0]?.totalSize || 0,
      totalChunks: totals[0]?.totalChunks || 0,
      indexedChunks: totals[0]?.indexedChunks || 0,
      lastIndexedAt: totals[0]?.lastIndexedAt,
    };
  }
}

export const documentService = new DocumentService();
