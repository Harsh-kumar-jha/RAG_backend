import { DocumentType } from "../documents";

export interface RetrievedChunk {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  content: string;
  pageNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  chunkIndex: number;
  relevanceScore: number;
  tags: string[];
  metadata?: Record<string, any>;
  vectorId?: string;
  chunkId?: string;
  version?: number;
  uploadedAt?: string;
  documentDate?: string;
  effectiveFrom?: string;
  trustScore?: number;
  retrievalDiagnostics?: Record<string, any>;
}

export interface RetrievedChunkInfo {
  vectorId: string;
  chunkId: string;
  documentId: string;
  chunkIndex: number;
}

export interface AdvisoryResponse {
  shortAnswer: string;
  recommendedClassification?: string;
  reasoning: string;
  sourceReferences: SourceReference[];
  alternateViews: string[];
  riskFlags: string[];
  confidenceScore: number;
  humanReviewRequired: boolean;
  queryType?: string;
}

export interface SourceReference {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  pageNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  snippet: string;
  relevanceScore: number;
  chunkId?: string;
  version?: number;
  uploadedAt?: string;
  documentDate?: string;
  trustScore?: number;
  freshnessScore?: number;
  sourceConfidence?: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  advisory?: AdvisoryResponse;
  timestamp: Date;
}

export interface StreamEvent {
  type: "sources" | "chunk" | "advisory" | "error" | "complete";
  data: any;
}
