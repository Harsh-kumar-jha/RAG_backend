/**
 * Agent Interfaces
 * All data structures shared across agent services
 */

import { RetrievedChunk, AdvisoryResponse, SourceReference } from "../chat/chat.interface";
import { HybridRetrievalResult } from "../retrieval/retrieval.interface";

/**
 * Query Analysis Result
 * Output of Query Agent
 */
export interface QueryAnalysis {
  originalQuery: string;
  intent: "classification" | "compliance" | "penalty" | "documentation" | "general" | "multi-hop";
  complexity: "simple" | "moderate" | "complex" | "multi-hop";
  entities: string[];
  requiresExpansion: boolean;
  isMultiHop: boolean;
  estimatedSubQueries: number;
  confidence: number; // 0-100
}

/**
 * Query Plan
 * Guidance for retrieval strategy
 */
export interface QueryPlan {
  originalQuery: string;
  analyzedIntent: string;
  complexity: string;
  entities: string[];
  retrievalStrategy: "standard" | "entity-focused" | "multi-hop" | "expansion";
  shouldUseHyDE: boolean;
  shouldExpandContext: boolean;
  shouldRetryOnLowConfidence: boolean;
}

/**
 * Retrieval Agent Result
 * Enhanced retrieval with diagnostics
 */
export interface RetrievalAgentResult {
  chunks: RetrievedChunk[];
  retrievalMethod: "standard" | "entity-focused" | "multi-hop" | "expanded";
  totalVariants: number;
  fusionMethod: string; // RRF, weighted sum, etc
  diagnostics: {
    vectorCandidates: number;
    keywordCandidates: number;
    fusedCandidates: number;
    retrievalConsistency: number;
    expandedContextUsed: boolean;
  };
}

/**
 * Chunk Validation Result
 */
export interface ChunkValidationResult {
  chunkId: string;
  isValid: boolean;
  quality: "high" | "medium" | "low";
  issues: string[];
  score: number; // 0-100
}

/**
 * Validation Agent Result
 */
export interface ValidationAgentResult {
  validChunks: RetrievedChunk[];
  invalidChunks: RetrievedChunk[];
  validationDetails: ChunkValidationResult[];
  shouldRequestMoreChunks: boolean;
  averageQuality: number; // 0-100
}

/**
 * Reflection Result
 * Quality analysis of answer
 */
export interface ReflectionResult {
  answerQuality: "high" | "medium" | "low";
  missingFacts: string[];
  unsupportedClaims: string[];
  contradictions: string[];
  gaps: string[];
  shouldRetry: boolean;
  retryStrategy?: "expand_context" | "rewrite_query" | "adjust_parameters";
  confidence: number; // 0-100
}

/**
 * Gap Agent Result
 */
export interface GapAgentResult {
  hasGaps: boolean;
  gaps: string[];
  attemptedRetries: number;
  maxRetriesReached: boolean;
  supplementaryChunks?: RetrievedChunk[];
  updatedConfidence?: number;
}

/**
 * Verification Result
 * Final support validation
 */
export interface VerificationResult {
  totalClaims: number;
  supportedClaims: number;
  unsupportedClaims: number;
  supportRatio: number; // 0-1
  removedSentences: string[];
  finalAnswer: string;
  trustworthy: boolean;
}

/**
 * Verification Agent Result
 */
export interface VerificationAgentResult {
  verification: VerificationResult;
  modifiedAnswer?: AdvisoryResponse;
  shouldFlagForHumanReview: boolean;
}

/**
 * Enhanced Confidence Components
 */
export interface EnhancedConfidenceComponents {
  retrieval: number;
  reranker: number;
  groundedness: number;
  answerQuality: number; // from reflection
  supportRatio: number; // from verification
  contextRelevance: number;
  finalScore: number;
  factors: {
    supportedByContext: boolean;
    noHallucinations: boolean;
    completeCoverage: boolean;
    consistentWithMemo: boolean;
  };
}

/**
 * Agent Configuration
 */
export interface AgentConfig {
  enabled: boolean;
  queryAgent: {
    enabled: boolean;
    complexityThreshold: number; // 0-1
  };
  retrievalAgent: {
    enabled: boolean;
    expandContextOnLowConfidence: boolean;
    multiHopMaxDepth: number;
  };
  validationAgent: {
    enabled: boolean;
    qualityThreshold: number; // 0-1
    removeInvalidChunks: boolean;
  };
  reflectionAgent: {
    enabled: boolean;
    retryOnLowQuality: boolean;
    maxRetries: number;
  };
  gapAgent: {
    enabled: boolean;
    confidenceThreshold: number; // 0-1
    maxRetries: number;
    expandContextSize: number; // number of sibling chunks
  };
  verificationAgent: {
    enabled: boolean;
    supportRatioThreshold: number; // 0-1
    removeSupportedSentencesOnly: boolean;
  };
}

/**
 * Agentic RAG Pipeline Result
 */
export interface AgenticRagPipelineResult {
  originalQuery: string;
  queryAnalysis?: QueryAnalysis;
  retrievalResult: RetrievalAgentResult | HybridRetrievalResult;
  validationResult?: ValidationAgentResult;
  answer: AdvisoryResponse;
  reflectionResult?: ReflectionResult;
  gapResult?: GapAgentResult;
  verificationResult?: VerificationAgentResult;
  enhancedConfidence?: EnhancedConfidenceComponents;
  totalAgentLatencyMs: number;
  agentMetrics: {
    queryAgentLatencyMs: number;
    retrievalAgentLatencyMs: number;
    validationAgentLatencyMs: number;
    reflectionAgentLatencyMs: number;
    gapAgentLatencyMs: number;
    verificationAgentLatencyMs: number;
  };
}
