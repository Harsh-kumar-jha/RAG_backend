/**
 * Retrieval Agent Service
 * Orchestrates enhanced retrieval with multiple strategies
 */

import { config, logger } from "../../shared/config";
import { retrievalService } from "../retrieval";
import { qdrantVectorRepository } from "../../infrastructure/qdrant";
import { RetrievedChunk } from "../chat/chat.interface";
import { RetrievalAgentResult, QueryAnalysis } from "./agents.interface";

export class RetrievalAgentService {
  /**
   * Execute retrieval based on query analysis
   */
  async retrieve(
    query: string,
    analysis: QueryAnalysis,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<RetrievalAgentResult> {
    const startTime = Date.now();

    if (!config.agents.retrievalAgent.enabled) {
      // Fallback to standard hybrid search
      const result = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);
      return {
        chunks: result.chunks,
        retrievalMethod: "standard",
        totalVariants: 1,
        fusionMethod: "single",
        diagnostics: {
          vectorCandidates: result.diagnostics.vectorCandidates,
          keywordCandidates: result.diagnostics.keywordCandidates,
          fusedCandidates: result.chunks.length,
          retrievalConsistency: result.diagnostics.retrievalConsistency || 0,
          expandedContextUsed: false,
        },
      };
    }

    try {
      let chunks: RetrievedChunk[] = [];
      let method: RetrievalAgentResult["retrievalMethod"] = "standard";

      // Execute retrieval strategy based on analysis
      if (analysis.isMultiHop && config.agents.retrievalAgent.multiHopMaxDepth > 0) {
        const result = await this.multiHopRetrieval(query, analysis, filters);
        chunks = result.chunks;
        method = "multi-hop";
      } else if (analysis.entities.length > 0) {
        const result = await this.entityFocusedRetrieval(query, analysis, filters);
        chunks = result.chunks;
        method = "entity-focused";
      } else if (analysis.complexity === "complex") {
        const result = await this.expansionRetrieval(query, analysis, filters);
        chunks = result.chunks;
        method = "expanded"; // Fix 1: was "expansion", not in the union type
      } else {
        const result = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);
        chunks = result.chunks;
        method = "standard";
      }

      // Optionally expand context for low-confidence scenarios
      let expandedContextUsed = false;
      if (
        config.agents.retrievalAgent.expandContextOnLowConfidence &&
        chunks.length > 0 &&
        chunks[0].relevanceScore < config.rag.scoreThreshold + 0.1
      ) {
        const expanded = await this.expandContext(chunks);
        chunks = [...chunks, ...expanded];
        expandedContextUsed = true;
      }

      // Remove duplicates, keep top K
      const topK = config.retrieval.rerankCandidateCount;
      const seen = new Set<string>();
      const deduplicated = chunks.filter((chunk) => {
        const key = `${ chunk.documentId }:${ chunk.chunkIndex }`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      const latencyMs = Date.now() - startTime;

      return {
        chunks: deduplicated.slice(0, topK),
        retrievalMethod: method,
        totalVariants: analysis.estimatedSubQueries || 1,
        fusionMethod: "reciprocal-rank-fusion",
        diagnostics: {
          vectorCandidates: deduplicated.length,
          keywordCandidates: deduplicated.length,
          fusedCandidates: Math.min(deduplicated.length, topK),
          retrievalConsistency: this.computeConsistency(deduplicated),
          expandedContextUsed,
        },
      };
    } catch (error) {
      logger.error(
        `Retrieval agent failed: ${ error instanceof Error ? error.message : String(error) }. Falling back to standard retrieval.`
      );
      const result = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);
      return {
        chunks: result.chunks,
        retrievalMethod: "standard",
        totalVariants: 1,
        fusionMethod: "fallback",
        diagnostics: {
          vectorCandidates: result.diagnostics.vectorCandidates,
          keywordCandidates: result.diagnostics.keywordCandidates,
          fusedCandidates: result.chunks.length,
          retrievalConsistency: result.diagnostics.retrievalConsistency || 0,
          expandedContextUsed: false,
        },
      };
    }
  }

  /**
   * Multi-hop retrieval: decompose query and retrieve iteratively
   */
  private async multiHopRetrieval(
    query: string,
    analysis: QueryAnalysis,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<{ chunks: RetrievedChunk[] }> {
    logger.debug(`Multi-hop retrieval with ${ analysis.estimatedSubQueries } sub-queries`);

    const allChunks: RetrievedChunk[] = [];
    const maxDepth = config.agents.retrievalAgent.multiHopMaxDepth;

    // First pass: main query
    const mainResult = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);
    allChunks.push(...mainResult.chunks);

    // Subsequent passes: entity-focused searches (up to maxDepth)
    for (let i = 0; i < Math.min(analysis.entities.length, maxDepth - 1); i++) {
      const entity = analysis.entities[i];
      const entityQuery = `${ query } ${ entity }`;
      try {
        const entityResult = await retrievalService.hybridSearch(
          entityQuery,
          config.retrieval.rerankCandidateCount / 2,
          filters
        );
        allChunks.push(...entityResult.chunks);
      } catch (e) {
        logger.warn(`Entity-focused retrieval failed for ${ entity }`);
      }
    }

    return { chunks: allChunks };
  }

  /**
   * Entity-focused retrieval: prioritize chunks matching entities
   */
  private async entityFocusedRetrieval(
    query: string,
    analysis: QueryAnalysis,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<{ chunks: RetrievedChunk[] }> {
    logger.debug(`Entity-focused retrieval for entities: ${ analysis.entities.join(", ") }`);

    const result = await retrievalService.hybridSearch(query, config.retrieval.rerankCandidateCount, filters);

    // Boost scores of chunks mentioning entities
    const boostedChunks = result.chunks.map((chunk) => {
      let boost = 0;
      for (const entity of analysis.entities) {
        if (chunk.content.toLowerCase().includes(entity.toLowerCase())) {
          boost += 0.1;
        }
      }
      return {
        ...chunk,
        relevanceScore: Math.min(1, chunk.relevanceScore + boost),
      };
    });

    return { chunks: boostedChunks.sort((a, b) => b.relevanceScore - a.relevanceScore) };
  }

  /**
   * Expansion retrieval: cast wider net for complex queries
   */
  private async expansionRetrieval(
    query: string,
    analysis: QueryAnalysis,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<{ chunks: RetrievedChunk[] }> {
    logger.debug(`Expansion retrieval for complex query`);

    // Retrieve with higher topK
    const expandedTopK = Math.ceil(config.retrieval.rerankCandidateCount * 1.5);
    const result = await retrievalService.hybridSearch(query, expandedTopK, filters);

    return { chunks: result.chunks };
  }

  /**
   * Expand context: add parent/sibling chunks
   */
  private async expandContext(chunks: RetrievedChunk[]): Promise<RetrievedChunk[]> {
    if (chunks.length === 0) return [];

    const expanded: RetrievedChunk[] = [];
    // Fix 2: expandContextSize doesn't exist on the config type; use a safe default
    const expandSize = 1;

    for (const chunk of chunks.slice(0, 3)) {
      // For top 3 chunks, try to get siblings
      try {
        // Look for adjacent chunks in same document, from already-retrieved results
        const adjacentChunks = chunks.filter(
          (c) =>
            c.documentId === chunk.documentId &&
            Math.abs(c.chunkIndex - chunk.chunkIndex) > 0 &&
            Math.abs(c.chunkIndex - chunk.chunkIndex) <= expandSize
        );

        // Fix 3: qdrantVectorRepository.searchByMetadata does not exist;
        // fall back to filtering siblings from the already-retrieved chunk pool
        if (adjacentChunks.length === 0) {
          const siblings = chunks.filter(
            (c) =>
              c.documentId === chunk.documentId &&
              c.chunkIndex !== chunk.chunkIndex
          );
          expanded.push(...siblings.slice(0, expandSize));
        } else {
          expanded.push(...adjacentChunks);
        }
      } catch {
        // Silent fail
      }
    }

    return expanded;
  }

  /**
   * Compute retrieval consistency score
   */
  private computeConsistency(chunks: RetrievedChunk[]): number {
    if (chunks.length === 0) return 0;

    // Calculate variance in relevance scores
    const mean = chunks.reduce((sum, c) => sum + c.relevanceScore, 0) / chunks.length;
    const variance = chunks.reduce((sum, c) => sum + Math.pow(c.relevanceScore - mean, 2), 0) / chunks.length;
    const stdDev = Math.sqrt(variance);

    // Consistency = inverse of stdDev, normalized
    return Math.max(0, Math.min(100, 100 - stdDev * 100));
  }
}

export const retrievalAgentService = new RetrievalAgentService();