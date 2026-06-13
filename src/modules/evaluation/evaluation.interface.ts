import { AdvisoryResponse, SourceReference } from "../chat/chat.interface";

export type EvaluationDifficulty = "easy" | "medium" | "hard";
export type HallucinationSeverity = "low" | "medium" | "high";

export interface RagEvaluationCase {
  id: string;
  query: string;
  expectedAnswer?: string;
  expectedKeyFacts?: string[];
  expectedSourceDocument?: string;
  expectedPageNumber?: number;
  requiredRiskFlags?: string[];
  adversarial?: boolean;
  expectInsufficientEvidence?: boolean;
  category?: string;
  difficulty?: EvaluationDifficulty;
  tags?: string[];
  expectedConfidenceRange?: {
    min: number;
    max: number;
  };
  filters?: {
    documentTypes?: string[];
    tags?: string[];
    documentIds?: string[];
  };
}

export interface RetrievalEvaluationMetrics {
  recallAtK: number;
  precisionAtK: number;
  mrr: number;
  ndcg: number;
  hitRate: number;
  contextRecall: number;
  contextPrecision: number;
}

export interface AnswerQualityMetrics {
  factCoverage: number;
  answerCorrectness: number;
  answerRelevance: number;
  completeness: number;
  groundedness: number;
}

export interface FaithfulnessEvaluation {
  faithfulnessScore: number;
  hallucinations: HallucinationClaim[];
  unsupportedClaims: HallucinationClaim[];
}

export interface HallucinationClaim {
  claim: string;
  evidenceFound: boolean;
  severity: HallucinationSeverity;
}

export interface HallucinationMetrics {
  hallucinationScore: number;
  hallucinationCount: number;
  unsupportedClaims: HallucinationClaim[];
  hallucinationSeverity: HallucinationSeverity;
}

export interface CitationMetrics {
  citationAccuracy: number;
  citationExists: boolean;
  correctSource: boolean;
  correctPage: boolean;
  supportsAnswer: boolean;
}

export interface ConfidenceCalibrationMetrics {
  confidenceScore: number;
  actualCorrectness: number;
  expectedCalibrationError: number;
  brierScore: number;
  calibrationStatus: "calibrated" | "overconfident" | "underconfident";
}

export interface EvaluationScoreBreakdown {
  retrievalScore: number;
  correctnessScore: number;
  faithfulnessScore: number;
  hallucinationScore: number;
  citationScore: number;
  calibrationScore: number;
  adversarialScore: number;
  latencyScore: number;
}

export interface RagEvaluationCaseResult {
  id: string;
  query: string;
  category?: string;
  difficulty?: EvaluationDifficulty;
  tags?: string[];
  generatedAnswer: AdvisoryResponse;
  retrievedSources: SourceReference[];
  retrievalMetrics: RetrievalEvaluationMetrics;
  answerMetrics: AnswerQualityMetrics;
  faithfulness: FaithfulnessEvaluation;
  hallucination: HallucinationMetrics;
  citation: CitationMetrics;
  confidence: ConfidenceCalibrationMetrics;
  adversarialRobustness: number;
  latencyMs: number;
  costEstimate: {
    estimatedPromptChars: number;
    estimatedCompletionChars: number;
    efficiencyScore: number;
  };
  scoreBreakdown: EvaluationScoreBreakdown;
  score: number;
  passed: boolean;
  expectedUnsupported: boolean;
  unsupportedCorrect: boolean;
}

export interface ReliabilityCurvePoint {
  bucket: string;
  count: number;
  averageConfidence: number;
  averageCorrectness: number;
}

export interface RagEvaluationReport {
  runId?: string;
  status: "not_evaluated" | "passed" | "failed";
  passThreshold: number;
  totalCases: number;
  passRate: number;
  overallScore: number;
  metrics: {
    retrieval: RetrievalEvaluationMetrics;
    answerQuality: AnswerQualityMetrics;
    faithfulnessScore: number;
    hallucinationRate: number;
    citationAccuracy: number;
    adversarialPassRate: number;
    averageLatencyMs: number;
    confidenceCalibration: {
      expectedCalibrationError: number;
      brierScore: number;
      reliabilityCurve: ReliabilityCurvePoint[];
    };
    costEfficiencyScore: number;
  };
  scoreBreakdown: EvaluationScoreBreakdown;
  qualityGates: {
    answerCorrectnessPassed: boolean;
    faithfulnessPassed: boolean;
    hallucinationPassed: boolean;
    citationPassed: boolean;
    calibrationPassed: boolean;
    adversarialPassed: boolean;
  };
  results: RagEvaluationCaseResult[];
}
