import { RetrievedChunk } from "../chat/chat.interface";

export interface HybridRetrievalResult {
  chunks: RetrievedChunk[];
  diagnostics: {
    vectorCandidates: number;
    keywordCandidates: number;
    fusedCandidates: number;
    retrievalConsistency: number;
    cacheHit: boolean;
    queryVariants?: string[];
    rewrittenQuery?: string;
    hydeUsed?: boolean;
    correctivePasses?: number;
  };
}

export interface HybridRetrievalFilters {
  documentTypes?: string[];
  tags?: string[];
  documentIds?: string[];
}
