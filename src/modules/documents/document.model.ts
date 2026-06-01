import mongoose, { Schema, Document as MongoDocument } from "mongoose";
import { DocumentStatus, DocumentType } from "./document.interface";

export interface IDocument extends MongoDocument {
  _id: mongoose.Types.ObjectId;
  name: string;
  originalName: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
  contentHash: string;
  documentGroupId: string;
  version: number;
  previousVersionId?: mongoose.Types.ObjectId;
  latestVersionFlag: boolean;
  documentType: DocumentType;
  tags: string[];
  description?: string;
  sourceOwner?: string;
  jurisdiction?: string;
  documentDate?: Date;
  effectiveFrom?: Date;
  hsnCodes: string[];
  confidentiality: "public" | "internal" | "confidential" | "restricted";
  reviewStatus: "pending" | "approved" | "rejected" | "needs-review";
  status: DocumentStatus;
  totalChunks: number;
  indexedChunks: number;
  errorMessage?: string;
  uploadedAt: Date;
  indexedAt?: Date;
  metadata: Record<string, any>;
}

const DocumentSchema = new Schema<IDocument>(
  {
    name: { type: String, required: true, index: true },
    originalName: { type: String, required: true },
    filePath: { type: String, required: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    contentHash: { type: String, required: true, unique: true, sparse: true, index: true },
    documentGroupId: { type: String, required: true, index: true },
    version: { type: Number, required: true, default: 1, index: true },
    previousVersionId: { type: Schema.Types.ObjectId, ref: "Document" },
    latestVersionFlag: { type: Boolean, default: true, index: true },
    documentType: {
      type: String,
      required: true,
      enum: ["circular", "tariff", "case-law", "classification", "regulation", "notification", "other"],
      index: true,
    },
    tags: { type: [String], default: [], index: true },
    description: { type: String },
    sourceOwner: { type: String, index: true },
    jurisdiction: { type: String, index: true },
    documentDate: { type: Date },
    effectiveFrom: { type: Date },
    hsnCodes: { type: [String], default: [], index: true },
    confidentiality: {
      type: String,
      enum: ["public", "internal", "confidential", "restricted"],
      default: "confidential",
      index: true,
    },
    reviewStatus: {
      type: String,
      enum: ["pending", "approved", "rejected", "needs-review"],
      default: "pending",
      index: true,
    },
    status: {
      type: String,
      enum: ["uploaded", "extracting", "chunking", "embedding", "processing", "indexed", "failed"],
      default: "uploaded",
      index: true,
    },
    totalChunks: { type: Number, default: 0 },
    indexedChunks: { type: Number, default: 0 },
    errorMessage: { type: String },
    uploadedAt: { type: Date, default: Date.now, index: true },
    indexedAt: { type: Date },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

export const DocumentModel = mongoose.model<IDocument>("Document", DocumentSchema);
