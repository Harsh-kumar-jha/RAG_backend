/**
 * Confidence Orchestrator Service
 * Coordinates all confidence scoring components
 */

import { logger, config } from "../../shared/config";
import { retrievalConfidenceService } from "./retrieval-confidence.service";
import { rererankerService } from "./reranker.service";
import { groundednessValidatorService } from "./groundedness-validator.service";
import { confidenceScoreCalculatorService } from "./confidence-calculator.service";
import { ragasEvaluatorService, RagasEvaluationResult } from "./ragas-evaluator.service";
import {
  EnrichedAdvisoryResponse,
  ConfidenceLabel,
  RererankerInput,
  GroundednessValidationInput,
} from "./confidence.interface";
import { RetrievedChunk, AdvisoryResponse, SourceReference } from "../chat/chat.interface";

export interface ConfidenceOrchestrationInput {
  query: string;
  answer: AdvisoryResponse;
  retrievedChunks: RetrievedChunk[];
  startTime: number;
}

export class ConfidenceOrchestratorService {
  /**
   * Orchestrate complete confidence scoring pipeline
   */
  async scoreAnswer(input: ConfidenceOrchestrationInput): Promise<EnrichedAdvisoryResponse> {
    const { query, answer, retrievedChunks, startTime } = input;

    logger.info(`Starting confidence scoring for query: "${ query.substring(0, 50) }..."`);

    try {
      // Step 1: Retrieval confidence
      const retrievalScore = this.calculateRetrievalConfidence(retrievedChunks);
      const sourceSignals = this.calculateSourceSignals(retrievedChunks);
      logger.debug(`Retrieval score: ${ retrievalScore.toFixed(1) }`);

      // Step 2: Reranking
      const rerankedChunks = await this.rerankChunks(query, retrievedChunks);
      const rerankerScore = rerankedChunks.rerankerScore;
      logger.debug(`Reranker score: ${ rerankerScore.toFixed(1) }`);

      // Step 3: Groundedness validation
      const groundednessResult = await this.validateGroundedness(
        query,
        answer.shortAnswer,
        rerankedChunks.rankedChunks
      );
      logger.debug(`Groundedness score: ${ groundednessResult.score.toFixed(1) }`);

      // Step 4: RAGAS-style faithfulness/context scoring
      const ragasResult = ragasEvaluatorService.evaluate(query, answer, retrievedChunks);
      logger.debug(`RAGAS-style score: ${ ragasResult.finalScore.toFixed(1) }`);

      // Step 5: Calculate final confidence
      const confidenceResult = confidenceScoreCalculatorService.calculateConfidence({
        retrievalScore: Math.max(retrievalScore, ragasResult.contextRecall),
        rerankerScore: Math.max(rerankerScore, ragasResult.contextPrecision),
        groundednessScore: Math.max(groundednessResult.score, ragasResult.faithfulness),
        freshnessScore: sourceSignals.freshnessScore,
        trustScore: sourceSignals.trustScore,
        retrievalConsistency: sourceSignals.retrievalConsistency,
        weights: config.confidence.thresholds.final.weights,
      });

      // Use the calculated confidence directly (don't override with RAGAS)
      const finalConfidence = confidenceResult.finalScore;
      const finalLabel = this.getConfidenceLabel(finalConfidence);

      // Step 6: Build enriched response
      const processingTimeMs = Date.now() - startTime;
      const enrichedResponse = this.buildEnrichedResponse(
        answer,
        finalConfidence,
        finalLabel,
        retrievalScore,
        rerankerScore,
        groundednessResult.score,
        ragasResult,
        rerankedChunks.rankedChunks,
        groundednessResult.hallucinations,
        groundednessResult.supportedClaims,
        processingTimeMs,
        retrievedChunks.length,
        rerankedChunks.rankedChunks.length
      );

      logger.info(
        `Confidence scoring complete: score=${ finalConfidence.toFixed(1) }, ` +
        `label=${ finalLabel }, ` +
        `timeMs=${ processingTimeMs }`
      );

      return enrichedResponse;
    } catch (error) {
      logger.error("Error in confidence scoring pipeline:", error);
      // Return response with degraded confidence
      return this.buildFallbackResponse(
        answer,
        retrievedChunks
      );
    }
  }

  /**
   * Calculate retrieval confidence score
   */
  private calculateRetrievalConfidence(chunks: RetrievedChunk[]): number {
    if (chunks.length === 0) return 0;

    const scores = chunks.map((c) => Math.max(0, Math.min(1, c.relevanceScore || 0)));
    const result = retrievalConfidenceService.calculateConfidence({
      chunkScores: scores,
      threshold: config.confidence.thresholds.retrieval.minSimilarity,
      topK: config.confidence.thresholds.retrieval.topK,
    });

    return result.score;
  }

  private calculateSourceSignals(chunks: RetrievedChunk[]) {
    if (!chunks.length) {
      return {
        freshnessScore: 0,
        trustScore: 0,
        retrievalConsistency: 0,
      };
    }

    const freshnessScore = chunks.reduce((sum, chunk) => sum + this.freshnessScore(chunk.documentDate || chunk.uploadedAt), 0) / chunks.length;
    // Calculate trust based on document quality
    const trustScore = chunks.reduce((sum, chunk) => {
      let docTrust = 80; // Default medium trust

      // Official government/regulatory documents = high trust
      if (chunk.documentType?.toLowerCase().includes('regulation') ||
        chunk.documentType?.toLowerCase().includes('official') ||
        chunk.documentType?.toLowerCase().includes('government')) {
        docTrust = 95;
      }
      // Published guidelines = high trust
      else if (chunk.documentType?.toLowerCase().includes('guide') ||
        chunk.documentType?.toLowerCase().includes('directive')) {
        docTrust = 90;
      }
      // Internal documentation = medium-high trust
      else if (chunk.documentType?.toLowerCase().includes('memo') ||
        chunk.documentType?.toLowerCase().includes('internal')) {
        docTrust = 85;
      }
      // External/user-submitted = lower trust
      else if (chunk.documentType?.toLowerCase().includes('external') ||
        chunk.documentType?.toLowerCase().includes('user')) {
        docTrust = 60;
      }

      // Override with explicit trustScore if available
      return sum + (chunk.trustScore !== undefined ? chunk.trustScore * 100 : docTrust);
    }, 0) / chunks.length;
    const retrievalConsistency = Number(chunks[0]?.retrievalDiagnostics?.retrievalConsistency || 0);

    return {
      freshnessScore,
      trustScore,
      retrievalConsistency,
    };
  }

  private freshnessScore(dateValue?: string): number {
    if (!dateValue) return 50;
    const timestamp = new Date(dateValue).getTime();
    if (Number.isNaN(timestamp)) return 50;

    const ageDays = Math.max(0, (Date.now() - timestamp) / 86400000);
    if (ageDays <= 365) return 100;
    if (ageDays >= 3650) return 35;
    return Math.round(100 - ((ageDays - 365) / 3285) * 65);
  }

  /**
   * Rerank retrieved chunks
   */
  private async rerankChunks(query: string, chunks: RetrievedChunk[]) {
    const rererankerInput: RererankerInput = {
      query,
      chunks: chunks.map((c) => ({
        content: c.content,
        metadata: {
          documentId: c.documentId,
          chunkId: c.chunkId || `${ c.documentId }:${ c.chunkIndex }`,
          vectorId: c.vectorId || "",
          originalScore: c.relevanceScore || 0.75,
          chunkIndex: c.chunkIndex,
        },
      })),
      topK: config.confidence.thresholds.reranker.topK,
    };

    return rererankerService.rerank(rererankerInput);
  }

  /**
   * Validate groundedness
   */
  private async validateGroundedness(
    query: string,
    answer: string,
    chunks: any[]
  ) {
    const validationInput: GroundednessValidationInput = {
      query,
      answer,
      chunks: chunks.map((c) => ({
        content: c.content,
        metadata: {
          documentId: c.metadata.documentId,
          chunkId: c.metadata.chunkId,
        },
      })),
    };

    return groundednessValidatorService.validateGroundedness(validationInput);
  }

  /**
   * Build enriched response with confidence metadata
   */
  private buildEnrichedResponse(
    baseAnswer: AdvisoryResponse,
    confidence: number,
    label: ConfidenceLabel,
    retrievalScore: number,
    rerankerScore: number,
    groundednessScore: number,
    ragasResult: RagasEvaluationResult,
    sources: any[],
    hallucinations: any[],
    supportedClaims: any[],
    processingTimeMs: number,
    chunksRetrieved: number,
    chunksReranked: number
  ): EnrichedAdvisoryResponse {
    return {
      answer: baseAnswer.shortAnswer,
      confidence,
      confidenceLabel: label,
      retrievalScore,
      rerankerScore,
      groundednessScore,
      sources: sources.map((s) => ({
        chunkId: s.metadata.chunkId,
        vectorId: s.metadata.vectorId,
        documentId: s.metadata.documentId,
        score: s.rerankerScore,
        relevanceScore: s.metadata.originalScore,
        snippet: s.content.substring(0, 200) + (s.content.length > 200 ? "..." : ""),
      })),
      groundedness: {
        isGrounded: groundednessScore >= config.confidence.thresholds.groundedness.minScore * 100,
        hallucinations,
        supportedClaims,
      },
      ragas: ragasResult,
      metadata: {
        processingTimeMs,
        chunksRetrieved,
        chunksReranked,
        chunksUsed: sources.length,
      },
    };
  }

  private getConfidenceLabel(score: number): ConfidenceLabel {
    if (score >= 90) return "highly_confident";
    if (score >= 75) return "confident";
    if (score >= 50) return "partial_confidence";
    return "low_confidence";
  }

  /**
   * Build fallback response with reduced confidence
   */
  private buildFallbackResponse(
    baseAnswer: AdvisoryResponse,
    chunks: RetrievedChunk[]
  ): EnrichedAdvisoryResponse {
    logger.warn("Returning fallback response with reduced confidence due to scoring pipeline failure");

    return {
      answer: baseAnswer.shortAnswer,
      confidence: 50,
      confidenceLabel: "partial_confidence",
      retrievalScore: 60,
      rerankerScore: 60,
      groundednessScore: 50,
      sources: baseAnswer.sourceReferences.map((s) => ({
        chunkId: s.documentId,
        vectorId: "",
        documentId: s.documentId,
        score: s.relevanceScore,
        snippet: s.snippet || "",
      })),
      groundedness: {
        isGrounded: false,
        hallucinations: [],
        supportedClaims: [],
      },
      metadata: {
        processingTimeMs: 0,
        chunksRetrieved: chunks.length,
        chunksReranked: 0,
        chunksUsed: chunks.length,
      },
    };
  }

  /**
   * Get confidence summary
   */
  getConfidenceSummary(response: EnrichedAdvisoryResponse): string {
    return (
      `Confidence: ${ response.confidence.toFixed(1) }/100 (${ response.confidenceLabel }). ` +
      `Retrieval: ${ response.retrievalScore.toFixed(1) }, ` +
      `Reranker: ${ response.rerankerScore.toFixed(1) }, ` +
      `Groundedness: ${ response.groundednessScore.toFixed(1) }. ` +
      `Based on ${ response.metadata.chunksUsed } source(s).`
    );
  }
}

export const confidenceOrchestratorService = new ConfidenceOrchestratorService();
