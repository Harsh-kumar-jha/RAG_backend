export type DocumentType =
  | "circular"
  | "tariff"
  | "case-law"
  | "classification"
  | "regulation"
  | "notification"
  | "other";

export type DocumentStatus =
  | "uploaded"
  | "extracting"
  | "chunking"
  | "embedding"
  | "processing"
  | "indexed"
  | "failed";

export type ReviewStatus = "pending" | "approved" | "rejected" | "needs-review";

export type ConfidentialityLevel = "public" | "internal" | "confidential" | "restricted";

export interface AdvisoryDocumentMetadata {
  sourceOwner?: string;
  jurisdiction?: string;
  documentDate?: string;
  effectiveFrom?: string;
  hsnCodes?: string[];
  confidentiality?: ConfidentialityLevel;
  reviewStatus?: ReviewStatus;
  [key: string]: any;
}

export interface DocumentMetadata {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  source: string;
  pageNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  chunkIndex: number;
  totalChunks: number;
  uploadedAt: string;
  tags: string[];
  description?: string;
  metadata?: AdvisoryDocumentMetadata;
}

export interface QdrantPayload extends DocumentMetadata {
  content: string;
}

export interface UploadDocumentBody {
  documentType: DocumentType;
  tags?: string;
  description?: string;
  sourceOwner?: string;
  jurisdiction?: string;
  documentDate?: string;
  effectiveFrom?: string;
  hsnCodes?: string;
  confidentiality?: ConfidentialityLevel;
  reviewStatus?: ReviewStatus;
  metadata?: string | AdvisoryDocumentMetadata;
}
