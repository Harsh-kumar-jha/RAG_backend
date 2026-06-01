export interface RagEvaluationCase {
  id: string;
  query: string;
  expectedKeyFacts?: string[];
  expectedSourceDocument?: string;
  expectedPageNumber?: number;
  requiredRiskFlags?: string[];
  adversarial?: boolean;
  expectInsufficientEvidence?: boolean;
  filters?: {
    documentTypes?: string[];
    tags?: string[];
    documentIds?: string[];
  };
}

export interface RagEvaluationCaseResult {
  id: string;
  query: string;
  sourceHit: boolean;
  citationHit: boolean;
  keyFactsConfigured: number;
  retrievedSources: Array<{
    documentName: string;
    pageNumber?: number;
    relevanceScore: number;
  }>;
  score: number;
  latencyMs: number;
  expectedUnsupported: boolean;
  unsupportedCorrect: boolean;
}

export interface RagEvaluationReport {
  status: "not_evaluated" | "passed" | "failed";
  passThreshold: number;
  totalCases: number;
  passRate: number;
  metrics: {
    sourceHitRate: number;
    citationHitRate: number;
    recallAtK: number;
    precisionProxy: number;
    adversarialPassRate: number;
    averageLatencyMs: number;
    unsupportedAnswerRate: number;
    hallucinationTrackingRate: number;
    humanReviewCorrectness: number | null;
  };
  results: RagEvaluationCaseResult[];
}
