/**
 * Confidence Scoring System Interfaces
 * Production-grade confidence estimation for RAG responses
 */

export interface RetrievalConfidenceInput {
  chunkScores: number[]; // Similarity scores from vector search
  threshold: number; // Minimum similarity threshold
  topK: number; // Number of top chunks to consider
}

export interface RetrievalConfidenceResult {
  score: number; // 0-100
  normalizedScores: number[]; // Normalized similarity scores
  acceptedChunkCount: number; // Chunks passing threshold
  averageScore: number; // Average of accepted chunks
  quality: "high" | "medium" | "low";
}

export interface RererankerInput {
  query: string;
  chunks: RererankableChunk[];
  topK: number; // Final number of chunks to keep
}

export interface RererankableChunk {
  content: string;
  metadata: {
    documentId: string;
    chunkId: string;
    vectorId: string;
    originalScore: number;
    chunkIndex: number;
  };
}

export interface RererankerResult {
  rankedChunks: RererankedChunk[];
  rerankerScore: number; // 0-100, average of final chunks
}

export interface RererankedChunk extends RererankableChunk {
  rerankerScore: number; // Reranker confidence score 0-100
  rank: number; // Position after reranking
}

export interface GroundednessValidationInput {
  query: string;
  answer: string;
  chunks: GroundednessChunk[];
}

export interface GroundednessChunk {
  content: string;
  metadata: {
    documentId: string;
    chunkId: string;
  };
}

export interface GroundednessValidationResult {
  score: number; // 0-100
  isGrounded: boolean; // Above threshold
  hallucinations: HallucinationDetection[];
  supportedClaims: SupportedClaim[];
  reasoning: string;
}

export interface HallucinationDetection {
  claim: string;
  confidence: number; // 0-100, likelihood it's a hallucination
  reason: string;
}

export interface SupportedClaim {
  claim: string;
  supportingChunks: string[]; // chunkIds
  confidence: number; // 0-100
}

export interface ConfidenceScoreInput {
  retrievalScore: number; // 0-100
  rerankerScore: number; // 0-100
  groundednessScore: number; // 0-100
  freshnessScore?: number; // 0-100
  trustScore?: number; // 0-100
  retrievalConsistency?: number; // 0-100
  weights?: {
    retrieval: number; // default 0.5
    reranker: number; // default 0.3
    groundedness: number; // default 0.2
  };
}

export interface ConfidenceScoreResult {
  finalScore: number; // 0-100
  label: ConfidenceLabel;
  components: {
    retrieval: number;
    reranker: number;
    groundedness: number;
    freshness?: number;
    trust?: number;
    consistency?: number;
  };
  weights: {
    retrieval: number;
    reranker: number;
    groundedness: number;
  };
}

export type ConfidenceLabel = "highly_confident" | "confident" | "partial_confidence" | "low_confidence";

export interface EnrichedAdvisoryResponse {
  answer: string;
  confidence: number; // Final confidence 0-100
  confidenceLabel: ConfidenceLabel;
  retrievalScore: number;
  rerankerScore: number;
  groundednessScore: number;
  sources: EnrichedSourceReference[];
  groundedness: {
    isGrounded: boolean;
    hallucinations: HallucinationDetection[];
    supportedClaims: SupportedClaim[];
  };
  ragas?: {
    faithfulness: number;
    answerRelevancy: number;
    contextPrecision: number;
    contextRecall: number;
    finalScore: number;
    reasoning: string;
  };
  metadata: {
    processingTimeMs: number;
    chunksRetrieved: number;
    chunksReranked: number;
    chunksUsed: number;
  };
}

export interface EnrichedSourceReference {
  chunkId: string;
  vectorId: string;
  documentId: string;
  score: number; // Reranker score if available
  relevanceScore?: number;
  snippet: string;
  documentName?: string;
  pageNumber?: number;
  version?: number;
  uploadedAt?: string;
  documentDate?: string;
  trustScore?: number;
  freshnessScore?: number;
}

export interface ConfidenceAnalyticsRecord {
  sessionId: string;
  messageId: string;
  query: string;
  finalConfidence: number;
  confidenceLabel: ConfidenceLabel;
  retrievalScore: number;
  rerankerScore: number;
  groundednessScore: number;
  hallucinations: HallucinationDetection[];
  supportedClaims: SupportedClaim[];
  processingTimeMs: number;
  userFeedback?: {
    rating: 1 | 2 | 3 | 4 | 5;
    feedback: string;
  };
  createdAt: Date;
}

export interface ConfidenceThresholds {
  retrieval: {
    minSimilarity: number;
    topK: number;
  };
  reranker: {
    minScore: number;
    topK: number;
  };
  groundedness: {
    minScore: number;
    minSupportRatio: number;
  };
  final: {
    minConfidence: number;
    weights: {
      retrieval: number;
      reranker: number;
      groundedness: number;
    };
  };
}

export interface RerankerServiceConfig {
  type: "heuristic" | "groq" | "remote";
  model?: string;
  endpoint?: string;
  timeout?: number;
  retries?: number;
}

export interface ConfidenceScoringConfig {
  enabled: boolean;
  thresholds: ConfidenceThresholds;
  reranker: RerankerServiceConfig;
  groundednessValidator: {
    model: string;
    timeout: number;
  };
}
