/**
 * Gap Agent Service
 * Detects and attempts to fill gaps in retrieval/answer
 */

import { config, logger } from "../../shared/config";
import { retrievalService } from "../retrieval";
import { queryRewriteService } from "../query-processing";
import { RetrievedChunk } from "../chat/chat.interface";
import { GapAgentResult } from "./agents.interface";

export class GapAgentService {
  /**
   * Detect and attempt to fill gaps
   */
  async fillGaps(
    query: string,
    retrievedChunks: RetrievedChunk[],
    confidence: number,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<GapAgentResult> {
    if (!config.agents.gapAgent.enabled) {
      return {
        hasGaps: false,
        gaps: [],
        attemptedRetries: 0,
        maxRetriesReached: false,
      };
    }

    // Only attempt gap-filling if confidence is below threshold
    if (confidence >= config.agents.gapAgent.confidenceThreshold * 100) {
      return {
        hasGaps: false,
        gaps: [],
        attemptedRetries: 0,
        maxRetriesReached: false,
      };
    }

    logger.debug(`Gap agent triggered: confidence ${ confidence.toFixed(1) } < threshold ${ (config.agents.gapAgent.confidenceThreshold * 100).toFixed(1) }`);

    const gaps: string[] = [];
    let supplementaryChunks: RetrievedChunk[] = [];
    let attemptedRetries = 0;
    const maxRetries = config.agents.gapAgent.maxRetries;

    try {
      // Retry 1: Rewrite query
      if (attemptedRetries < maxRetries) {
        const rewrite = await queryRewriteService.rewrite(query);
        const rewriteResult = await retrievalService.hybridSearch(
          rewrite.rewrittenQuery,
          config.retrieval.rerankCandidateCount / 2,
          filters
        );

        if (
          rewriteResult.chunks.length > 0 &&
          rewriteResult.chunks[0].relevanceScore >
          retrievedChunks[0]?.relevanceScore + 0.1
        ) {
          logger.debug(`Gap agent: rewrite retrieval improved results`);
          supplementaryChunks.push(...rewriteResult.chunks);
          gaps.push("Improved results via query rewriting");
        }
        attemptedRetries++;
      }

      // Retry 2: Expanded query (add keywords)
      if (attemptedRetries < maxRetries && retrievedChunks.length > 0) {
        const expandedQuery = await this.expandQuery(query);
        const expandResult = await retrievalService.hybridSearch(
          expandedQuery,
          config.retrieval.rerankCandidateCount / 2,
          filters
        );

        if (expandResult.chunks.length > 0) {
          supplementaryChunks.push(...expandResult.chunks);
          gaps.push("Broader retrieval via query expansion");
        }
        attemptedRetries++;
      }

      // Retry 3: Relaxed threshold
      if (attemptedRetries < maxRetries) {
        const relaxedResult = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);

        if (
          relaxedResult.chunks.length > retrievedChunks.length + 5
        ) {
          const newChunks = relaxedResult.chunks.slice(retrievedChunks.length);
          supplementaryChunks.push(...newChunks);
          gaps.push("Additional context via relaxed threshold");
        }
        attemptedRetries++;
      }

      // Deduplicate and merge
      if (supplementaryChunks.length > 0) {
        const seen = new Set<string>();
        const merged: RetrievedChunk[] = [];

        for (const chunk of [...retrievedChunks, ...supplementaryChunks]) {
          const key = `${ chunk.documentId }:${ chunk.chunkIndex }`;
          if (!seen.has(key)) {
            merged.push(chunk);
            seen.add(key);
          }
        }

        supplementaryChunks = merged.slice(retrievedChunks.length);
      }

      const hasGaps = gaps.length > 0;
      const maxRetriesReached = attemptedRetries >= maxRetries;

      return {
        hasGaps,
        gaps,
        attemptedRetries,
        maxRetriesReached,
        supplementaryChunks: supplementaryChunks.slice(0, config.retrieval.rerankCandidateCount / 2),
        updatedConfidence: this.estimateUpdatedConfidence(confidence, gaps.length),
      };
    } catch (error) {
      logger.error(`Gap agent failed: ${ error instanceof Error ? error.message : String(error) }`);
      return {
        hasGaps: false,
        gaps: [],
        attemptedRetries,
        maxRetriesReached: attemptedRetries >= maxRetries,
      };
    }
  }

  /**
   * Expand query with synonyms and related terms
   */
  private async expandQuery(query: string): Promise<string> {
    const rewrite = await queryRewriteService.rewrite(query);
    const expandedTerms = rewrite.expandedTerms || [];

    if (expandedTerms.length > 0) {
      return `${ query } ${ expandedTerms.join(" ") }`;
    }

    return query;
  }

  /**
   * Estimate updated confidence based on gap-filling
   */
  private estimateUpdatedConfidence(originalConfidence: number, gapsFilled: number): number {
    // Conservative boost: +5 per gap filled, max +20
    const boost = Math.min(20, gapsFilled * 5);
    return Math.min(100, originalConfidence + boost);
  }
}

export const gapAgentService = new GapAgentService();
