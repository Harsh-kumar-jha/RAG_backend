/**
 * Agent Orchestrator Service
 * Coordinates all agents in the Agentic RAG pipeline
 */

import { BaseMessage } from "@langchain/core/messages";
import { config, logger } from "../../shared/config";
import { RetrievedChunk, AdvisoryResponse } from "../chat/chat.interface";
import { HybridRetrievalResult } from "../retrieval/retrieval.interface";
import {
  AgenticRagPipelineResult,
  AgentConfig,
  QueryAnalysis,
  RetrievalAgentResult,
  ValidationAgentResult,
} from "./agents.interface";
import { queryAgentService } from "./query-agent.service";
import { retrievalAgentService } from "./retrieval-agent.service";
import { validationAgentService } from "./validation-agent.service";
import { reflectionAgentService } from "./reflection-agent.service";
import { gapAgentService } from "./gap-agent.service";
import { verificationAgentService } from "./verification-agent.service";

export class AgentsOrchestratorService {
  /**
   * Execute full agentic RAG pipeline
   */
  async orchestrate(
    originalQuery: string,
    retrievalResult: HybridRetrievalResult | RetrievalAgentResult,
    answer: AdvisoryResponse,
    messages: BaseMessage[],
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<AgenticRagPipelineResult> {
    const startTime = Date.now();
    const metrics = {
      queryAgentLatencyMs: 0,
      retrievalAgentLatencyMs: 0,
      validationAgentLatencyMs: 0,
      reflectionAgentLatencyMs: 0,
      gapAgentLatencyMs: 0,
      verificationAgentLatencyMs: 0,
    };

    if (!config.agents.enabled) {
      return {
        originalQuery,
        retrievalResult,
        answer,
        totalAgentLatencyMs: 0,
        agentMetrics: metrics,
      };
    }

    const result: AgenticRagPipelineResult = {
      originalQuery,
      retrievalResult,
      answer,
      totalAgentLatencyMs: 0,
      agentMetrics: metrics,
    };

    try {
      // Step 1: Query Analysis
      if (config.agents.queryAgent.enabled) {
        const queryStart = Date.now();
        result.queryAnalysis = await queryAgentService.analyze(originalQuery);
        metrics.queryAgentLatencyMs = Date.now() - queryStart;
        logger.debug(
          `Query agent: ${ result.queryAnalysis.complexity } complexity, ` +
          `${ result.queryAnalysis.entities.length } entities, ` +
          `${ metrics.queryAgentLatencyMs }ms`
        );
      }

      // Step 2: Enhanced Retrieval (if analysis suggests improvement)
      if (config.agents.retrievalAgent.enabled && result.queryAnalysis) {
        const retrievalStart = Date.now();
        const enhancedRetrieval = await retrievalAgentService.retrieve(
          originalQuery,
          result.queryAnalysis,
          filters
        );
        metrics.retrievalAgentLatencyMs = Date.now() - retrievalStart;

        // Merge with existing retrieval.
        // Fix: cast to RetrievalAgentResult explicitly — the diagnostics shape we're
        // building matches RetrievalAgentResult, not HybridRetrievalResult (which
        // additionally requires `cacheHit` and other fields).
        if (
          enhancedRetrieval.diagnostics.expandedContextUsed ||
          enhancedRetrieval.retrievalMethod !== "standard"
        ) {
          result.retrievalResult = {
            chunks: this.mergeChunks(
              (retrievalResult as any).chunks || [],
              enhancedRetrieval.chunks
            ),
            retrievalMethod: enhancedRetrieval.retrievalMethod,
            totalVariants: enhancedRetrieval.totalVariants,
            fusionMethod: enhancedRetrieval.fusionMethod,
            diagnostics: enhancedRetrieval.diagnostics,
          } as RetrievalAgentResult;
          logger.debug(`Retrieval agent: ${ enhancedRetrieval.retrievalMethod } method, ${ metrics.retrievalAgentLatencyMs }ms`);
        }
      }

      // Step 3: Chunk Validation
      if (config.agents.validationAgent.enabled) {
        const validationStart = Date.now();
        const chunks = (result.retrievalResult as any).chunks || [];
        result.validationResult = await validationAgentService.validate(originalQuery, chunks);
        metrics.validationAgentLatencyMs = Date.now() - validationStart;

        if (
          config.agents.validationAgent.removeInvalidChunks &&
          result.validationResult.invalidChunks.length > 0
        ) {
          (result.retrievalResult as any).chunks = result.validationResult.validChunks;
          logger.debug(
            `Validation agent: removed ${ result.validationResult.invalidChunks.length } ` +
            `invalid chunks, ${ metrics.validationAgentLatencyMs }ms`
          );
        }
      }

      // Step 4: Answer Reflection
      let reflectionRetryCount = 0;
      if (config.agents.reflectionAgent.enabled) {
        let currentAnswer = answer;

        while (reflectionRetryCount < config.agents.reflectionAgent.maxRetries) {
          const reflectionStart = Date.now();
          result.reflectionResult = await reflectionAgentService.reflect(
            originalQuery,
            currentAnswer
          );
          metrics.reflectionAgentLatencyMs += Date.now() - reflectionStart;

          if (!result.reflectionResult.shouldRetry) {
            break;
          }

          reflectionRetryCount++;
          logger.debug(
            `Reflection agent: quality=${ result.reflectionResult.answerQuality }, ` +
            `retry ${ reflectionRetryCount }/${ config.agents.reflectionAgent.maxRetries }`
          );

          // Note: actual retry would require re-calling LLM with new context
          // For now, we just flag it for downstream handling
        }
      }

      // Step 5: Gap Filling
      if (config.agents.gapAgent.enabled) {
        const gapStart = Date.now();
        const chunks = (result.retrievalResult as any).chunks || [];
        result.gapResult = await gapAgentService.fillGaps(
          originalQuery,
          chunks,
          answer.confidenceScore,
          filters
        );
        metrics.gapAgentLatencyMs = Date.now() - gapStart;

        if (result.gapResult.supplementaryChunks && result.gapResult.supplementaryChunks.length > 0) {
          (result.retrievalResult as any).chunks = this.mergeChunks(
            chunks,
            result.gapResult.supplementaryChunks
          );
          logger.debug(
            `Gap agent: filled ${ result.gapResult.gaps.length } gaps, ` +
            `${ result.gapResult.supplementaryChunks.length } chunks, ${ metrics.gapAgentLatencyMs }ms`
          );
        }
      }

      // Step 6: Verification
      if (config.agents.verificationAgent.enabled) {
        const verificationStart = Date.now();
        const chunks = (result.retrievalResult as any).chunks || [];
        result.verificationResult = await verificationAgentService.verify(answer, chunks);
        metrics.verificationAgentLatencyMs = Date.now() - verificationStart;

        if (result.verificationResult.modifiedAnswer) {
          result.answer = result.verificationResult.modifiedAnswer;
          logger.debug(
            `Verification agent: support ratio ${ (result.verificationResult.verification.supportRatio * 100).toFixed(1) }%, ` +
            `${ metrics.verificationAgentLatencyMs }ms`
          );
        }
      }

      // Calculate enhanced confidence
      result.enhancedConfidence = this.calculateEnhancedConfidence(
        answer,
        result.reflectionResult,
        result.verificationResult,
        result.gapResult
      );

      result.totalAgentLatencyMs = Date.now() - startTime;

      logger.info(
        `Agentic RAG pipeline complete: ${ result.totalAgentLatencyMs }ms ` +
        `(query: ${ metrics.queryAgentLatencyMs }ms, ` +
        `retrieval: ${ metrics.retrievalAgentLatencyMs }ms, ` +
        `validation: ${ metrics.validationAgentLatencyMs }ms, ` +
        `reflection: ${ metrics.reflectionAgentLatencyMs }ms, ` +
        `gap: ${ metrics.gapAgentLatencyMs }ms, ` +
        `verification: ${ metrics.verificationAgentLatencyMs }ms)`
      );

      return result;
    } catch (error) {
      logger.error(
        `Agentic RAG pipeline failed: ${ error instanceof Error ? error.message : String(error) }`
      );
      // Return degraded response without agent enhancements
      return result;
    }
  }

  /**
   * Merge retrieved chunks, removing duplicates
   */
  private mergeChunks(existing: RetrievedChunk[], additional: RetrievedChunk[]): RetrievedChunk[] {
    const seen = new Set<string>();
    const merged: RetrievedChunk[] = [];

    for (const chunk of [...existing, ...additional]) {
      const key = `${ chunk.documentId }:${ chunk.chunkIndex }`;
      if (!seen.has(key)) {
        merged.push(chunk);
        seen.add(key);
      }
    }

    return merged;
  }

  /**
   * Calculate enhanced confidence with all agent signals
   */
  private calculateEnhancedConfidence(
    answer: AdvisoryResponse,
    reflection: any,
    verification: any,
    gap: any
  ): any {
    const baseConfidence = answer.confidenceScore;

    // Answer quality factor
    let answerQualityScore = 75;
    if (reflection?.answerQuality === "high") answerQualityScore = 90;
    else if (reflection?.answerQuality === "low") answerQualityScore = 40;

    // Support ratio factor
    let supportRatio = 1;
    if (verification?.verification) {
      supportRatio = verification.verification.supportRatio;
    }

    // Gap filling factor
    let contextRelevance = 80;
    if (gap?.hasGaps && gap.gaps.length > 0) {
      contextRelevance = Math.min(95, 80 + gap.gaps.length * 5);
    }

    // Calculate final enhanced confidence
    const weights = {
      base: 0.4,
      answerQuality: 0.25,
      supportRatio: 0.2,
      contextRelevance: 0.15,
    };

    const finalScore =
      baseConfidence * weights.base +
      answerQualityScore * weights.answerQuality +
      supportRatio * 100 * weights.supportRatio +
      contextRelevance * weights.contextRelevance;

    const clamped = Math.min(100, Math.max(0, finalScore));

    return {
      retrieval: baseConfidence,
      reranker: baseConfidence * 0.9,
      groundedness: baseConfidence * 0.85,
      answerQuality: answerQualityScore,
      supportRatio: supportRatio * 100,
      contextRelevance,
      finalScore: clamped,
      factors: {
        supportedByContext: supportRatio >= 0.7,
        noHallucinations: !(answer.riskFlags || []).some((f) =>
          /hallucination|unsupported/.test(f)
        ),
        completeCoverage: !(gap?.hasGaps) || gap.gaps.length === 0,
        consistentWithMemo: reflection?.contradictions?.length === 0,
      },
    };
  }
}

export const agentsOrchestratorService = new AgentsOrchestratorService();