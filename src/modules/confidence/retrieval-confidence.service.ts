/**
 * Retrieval Confidence Calculator
 * Calculates confidence based on vector similarity scores
 */

import { logger } from "../../shared/config";
import {
  RetrievalConfidenceInput,
  RetrievalConfidenceResult,
} from "./confidence.interface";

export class RetrievalConfidenceService {
  /**
   * Calculate retrieval confidence from similarity scores
   * @param input Similarity scores and thresholds
   * @returns Confidence result with normalized scores and quality assessment
   */
  calculateConfidence(input: RetrievalConfidenceInput): RetrievalConfidenceResult {
    const { chunkScores, threshold, topK } = input;

    if (!chunkScores || chunkScores.length === 0) {
      logger.warn("No chunk scores provided for retrieval confidence calculation");
      return {
        score: 0,
        normalizedScores: [],
        acceptedChunkCount: 0,
        averageScore: 0,
        quality: "low",
      };
    }

    // Use top-K scores only
    const topScores = chunkScores.slice(0, topK);

    // Filter scores above threshold
    const acceptedScores = topScores.filter((score) => score >= threshold);

    if (acceptedScores.length === 0) {
      logger.warn(
        `No chunk scores met retrieval threshold: ${ threshold }. ` +
        `Top scores: ${ topScores.slice(0, 3).map((s) => s.toFixed(2)).join(", ") }`
      );
      return {
        score: 0,
        normalizedScores: this.normalizeScores(topScores),
        acceptedChunkCount: 0,
        averageScore: 0,
        quality: "low",
      };
    }

    // Calculate average of accepted scores
    const averageScore = acceptedScores.reduce((a, b) => a + b, 0) / acceptedScores.length;

    // Normalize to 0-100 scale
    const normalizedScores = this.normalizeScores(acceptedScores);
    const finalScore = (averageScore / Math.max(averageScore, 1)) * 100;

    // Determine quality
    let quality: "high" | "medium" | "low";
    if (finalScore >= 80) quality = "high";
    else if (finalScore >= 60) quality = "medium";
    else quality = "low";

    logger.debug(
      `Retrieval confidence: score=${ finalScore.toFixed(2) }, ` +
      `accepted=${ acceptedScores.length }/${ topScores.length }, ` +
      `quality=${ quality }`
    );

    return {
      score: Math.min(100, finalScore),
      normalizedScores,
      acceptedChunkCount: acceptedScores.length,
      averageScore: Math.min(100, averageScore * 100),
      quality,
    };
  }

  /**
   * Normalize similarity scores (typically 0-1) to 0-100
   */
  private normalizeScores(scores: number[]): number[] {
    return scores.map((score) => Math.min(100, score * 100));
  }

  /**
   * Adjust retrieval score based on chunk count consistency
   * Penalize if too few chunks meet threshold
   */
  private adjustScoreForChunkConsistency(
    baseScore: number,
    acceptedCount: number,
    totalCount: number
  ): number {
    if (acceptedCount < 3 && totalCount >= 5) {
      // Penalize if only 1-2 chunks meet threshold when more were available
      const penalty = (1 - acceptedCount / 3) * 0.15;
      return Math.max(0, baseScore - penalty * 100);
    }
    return baseScore;
  }

  /**
   * Get quality assessment explanation
   */
  getQualityExplanation(result: RetrievalConfidenceResult): string {
    const { quality, acceptedChunkCount, averageScore } = result;

    switch (quality) {
      case "high":
        return `Excellent retrieval quality: ${ acceptedChunkCount } highly relevant chunks ` +
               `(avg score: ${ averageScore.toFixed(1) }/100)`;
      case "medium":
        return `Moderate retrieval quality: ${ acceptedChunkCount } relevant chunks ` +
               `(avg score: ${ averageScore.toFixed(1) }/100)`;
      case "low":
        return `Low retrieval quality: ${ acceptedChunkCount } chunks above threshold ` +
               `(avg score: ${ averageScore.toFixed(1) }/100)`;
      default:
        return "Unknown retrieval quality";
    }
  }
}

export const retrievalConfidenceService = new RetrievalConfidenceService();
