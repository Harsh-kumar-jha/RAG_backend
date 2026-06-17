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

    // Calculate base weighted score from quality components
    const baseScore =
      retrievalScore * weights.retrieval +
      rerankerScore * weights.reranker +
      groundednessScore * weights.groundedness;

    // Apply trust, freshness, and consistency as secondary adjustments
    // These are meta-signals about the context quality
    const trustAdjustment = (trustScore - 50) * 0.005; // -0.25 to +0.25
    const freshnessAdjustment = (freshnessScore - 50) * 0.003; // -0.15 to +0.15
    const consistencyAdjustment = retrievalConsistency * 0.01; // 0 to +1.0

    const finalScore = Math.min(
      100,
      Math.max(
        0,
        baseScore + trustAdjustment + freshnessAdjustment + consistencyAdjustment
      )
    );

    // Determine confidence label
    const label = this.getConfidenceLabel(finalScore);

    logger.debug(
      `Confidence calculation: ${ finalScore.toFixed(1) } ` +
      `(Base: R=${ retrievalScore.toFixed(1) }*${ weights.retrieval } + ` +
      `Re=${ rerankerScore.toFixed(1) }*${ weights.reranker } + ` +
      `G=${ groundednessScore.toFixed(1) }*${ weights.groundedness } = ${ baseScore.toFixed(1) }; ` +
      `Adjustments: Trust=${ trustAdjustment.toFixed(2) } + Freshness=${ freshnessAdjustment.toFixed(2) } + Consistency=${ consistencyAdjustment.toFixed(2) })`
    );

    return {
      finalScore,
      label,
      components: {
        retrieval: retrievalScore,
        reranker: rerankerScore,
        groundedness: groundednessScore,
      },
      weights,
    };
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
      queryComplexity?: number;  // 0-1, higher = more complex
      documentCoverage?: number; // 0-1, ratio of query topics covered
      answerLength?: number;     // 0-1, longer answers typically more complex
      sourceConflict?: boolean;  // If sources contradict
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

  /**
   * Map a numeric score to a ConfidenceLabel
   */
  private getConfidenceLabel(score: number): ConfidenceLabel {
    if (score >= 80) return "highly_confident";
    if (score >= 60) return "confident";
    if (score >= 40) return "partial_confidence";
    return "low_confidence";
  }
}

export const confidenceScoreCalculatorService =
  new ConfidenceScoreCalculatorService();