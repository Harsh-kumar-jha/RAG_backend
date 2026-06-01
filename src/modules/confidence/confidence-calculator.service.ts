/**
 * Confidence Score Calculator
 * Main orchestrator for confidence scoring
 */

import { logger } from "../../shared/config";
import {
  ConfidenceScoreInput,
  ConfidenceScoreResult,
  ConfidenceLabel,
} from "./confidence.interface";

export class ConfidenceScoreCalculatorService {
  /**
   * Calculate final confidence score from components
   */
  calculateConfidence(input: ConfidenceScoreInput): ConfidenceScoreResult {
    const {
      retrievalScore,
      rerankerScore,
      groundednessScore,
      freshnessScore = 50,
      trustScore = 80,
      retrievalConsistency = 0,
      weights = {
        retrieval: 0.5,
        reranker: 0.3,
        groundedness: 0.2,
      },
    } = input;

    // Validate weights sum to 1.0
    const weightSum = weights.retrieval + weights.reranker + weights.groundedness;
    if (Math.abs(weightSum - 1.0) > 0.01) {
      logger.warn(`Confidence weights do not sum to 1.0: ${ weightSum }`);
    }

    // Calculate weighted score
    const finalScore =
      retrievalScore * weights.retrieval +
      rerankerScore * weights.reranker +
      groundednessScore * weights.groundedness;

    const adjustedScore =
      finalScore * 0.82 +
      freshnessScore * 0.06 +
      trustScore * 0.07 +
      retrievalConsistency * 0.05;

    // Clamp to 0-100
    const clampedScore = Math.min(100, Math.max(0, adjustedScore));

    // Determine confidence label
    const label = this.getConfidenceLabel(clampedScore);

    logger.debug(
      `Confidence calculation: ${ clampedScore.toFixed(1) } ` +
      `(R=${ retrievalScore.toFixed(1) } * ${ weights.retrieval }, ` +
      `Re=${ rerankerScore.toFixed(1) } * ${ weights.reranker }, ` +
      `G=${ groundednessScore.toFixed(1) } * ${ weights.groundedness })`
    );

    return {
      finalScore: clampedScore,
      label,
      components: {
        retrieval: retrievalScore,
        reranker: rerankerScore,
        groundedness: groundednessScore,
        freshness: freshnessScore,
        trust: trustScore,
        consistency: retrievalConsistency,
      },
      weights,
    };
  }

  /**
   * Map confidence score to label
   */
  private getConfidenceLabel(score: number): ConfidenceLabel {
    if (score >= 90) return "highly_confident";
    if (score >= 75) return "confident";
    if (score >= 50) return "partial_confidence";
    return "low_confidence";
  }

  /**
   * Get human-readable confidence description
   */
  getConfidenceDescription(label: ConfidenceLabel, score: number): string {
    const descriptions: Record<ConfidenceLabel, string> = {
      highly_confident:
        "Very high confidence in this answer. It is well-supported by retrieved context.",
      confident:
        "Good confidence in this answer. Most details are supported by context.",
      partial_confidence:
        "Moderate confidence. Some details may be inferred or partially supported.",
      low_confidence:
        "Low confidence. Answer may contain unsupported claims or insufficient evidence.",
    };

    return `${ descriptions[label] } (Score: ${ score.toFixed(1) }/100)`;
  }

  /**
   * Adjust confidence based on additional factors
   */
  adjustConfidenceForFactors(
    baseScore: number,
    factors: {
      queryComplexity?: number; // 0-1, higher = more complex
      documentCoverage?: number; // 0-1, ratio of query topics covered
      answerLength?: number; // 0-1, longer answers typically more complex
      sourceConflict?: boolean; // If sources contradict
    }
  ): number {
    let adjustedScore = baseScore;

    // Penalize complex queries with low evidence
    if (factors.queryComplexity && factors.queryComplexity > 0.7) {
      if (baseScore < 70) {
        adjustedScore -= 10;
      }
    }

    // Penalize poor document coverage
    if (factors.documentCoverage && factors.documentCoverage < 0.5) {
      adjustedScore -= 15;
    }

    // Penalize conflicting sources
    if (factors.sourceConflict) {
      adjustedScore -= 20;
    }

    return Math.min(100, Math.max(0, adjustedScore));
  }

  /**
   * Generate confidence reasoning
   */
  generateReasoning(result: ConfidenceScoreResult): string {
    const { finalScore, components } = result;

    let reasoning = "Confidence score breakdown: ";

    if (components.retrieval > 80) {
      reasoning += "Strong retrieval quality. ";
    } else if (components.retrieval > 60) {
      reasoning += "Moderate retrieval quality. ";
    } else {
      reasoning += "Weak retrieval quality. ";
    }

    if (components.reranker > 80) {
      reasoning += "Highly relevant chunks selected. ";
    } else if (components.reranker > 60) {
      reasoning += "Moderately relevant chunks. ";
    } else {
      reasoning += "Low relevance ranking. ";
    }

    if (components.groundedness > 80) {
      reasoning += "Answer is well-grounded in context.";
    } else if (components.groundedness > 60) {
      reasoning += "Answer has reasonable grounding.";
    } else {
      reasoning += "Answer has limited grounding or potential hallucinations.";
    }

    return reasoning;
  }
}

export const confidenceScoreCalculatorService =
  new ConfidenceScoreCalculatorService();
