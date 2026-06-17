/**
 * Validation Agent Service
 * Validates quality of retrieved chunks before feeding to LLM
 */

import { config, logger } from "../../shared/config";
import { RetrievedChunk } from "../chat/chat.interface";
import { ValidationAgentResult, ChunkValidationResult } from "./agents.interface";

export class ValidationAgentService {
  /**
   * Validate chunks and filter low-quality ones
   */
  async validate(query: string, chunks: RetrievedChunk[]): Promise<ValidationAgentResult> {
    if (!config.agents.validationAgent.enabled) {
      return {
        validChunks: chunks,
        invalidChunks: [],
        validationDetails: [],
        shouldRequestMoreChunks: chunks.length < config.rag.topK,
        averageQuality: this.computeAverageQuality(chunks),
      };
    }

    const validationDetails: ChunkValidationResult[] = [];
    const validChunks: RetrievedChunk[] = [];
    const invalidChunks: RetrievedChunk[] = [];

    for (const chunk of chunks) {
      const validation = await this.validateChunk(query, chunk);
      validationDetails.push(validation);

      if (validation.isValid) {
        validChunks.push(chunk);
      } else {
        invalidChunks.push(chunk);
      }
    }

    const qualityThreshold = config.agents.validationAgent.qualityThreshold;
    const shouldRequestMore = validChunks.filter((c) => c.relevanceScore >= qualityThreshold).length < config.rag.topK;

    logger.debug(
      `Validation complete: ${ validChunks.length }/${ chunks.length } valid, ` +
      `avg quality: ${ this.computeAverageQuality(validChunks).toFixed(1) }`
    );

    return {
      validChunks,
      invalidChunks,
      validationDetails,
      shouldRequestMoreChunks: shouldRequestMore,
      averageQuality: this.computeAverageQuality(validChunks),
    };
  }

  /**
   * Validate individual chunk
   */
  private async validateChunk(query: string, chunk: RetrievedChunk): Promise<ChunkValidationResult> {
    const issues: string[] = [];
    let score = 100;

    // Check 1: Content length
    if (chunk.content.length < 50) {
      issues.push("Chunk too short");
      score -= 20;
    }

    // Check 2: Relevance score
    if (chunk.relevanceScore < config.rag.scoreThreshold) {
      issues.push("Low relevance score");
      score -= 30;
    }

    // Check 3: Query term coverage
    const queryCoverage = this.computeQueryCoverage(query, chunk.content);
    if (queryCoverage < 0.2) {
      issues.push("Poor query term coverage");
      score -= 15;
    }

    // Check 4: Completeness (not truncated)
    if (this.looksLikeTruncated(chunk.content)) {
      issues.push("Chunk appears truncated");
      score -= 10;
    }

    // Check 5: Metadata presence
    if (!chunk.documentId || !chunk.documentName) {
      issues.push("Missing metadata");
      score -= 5;
    }

    // Check 6: Metadata quality
    if (chunk.tags && chunk.tags.length === 0 && config.rag.topK > 0) {
      // No penalty if tags are optional
    }

    // Determine quality level
    let quality: "high" | "medium" | "low";
    if (score >= 80) quality = "high";
    else if (score >= 50) quality = "medium";
    else quality = "low";

    const isValid = quality !== "low" || !config.agents.validationAgent.removeInvalidChunks;

    return {
      chunkId: chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`,
      isValid,
      quality,
      issues,
      score: Math.max(0, score),
    };
  }

  /**
   * Compute query term coverage in chunk
   */
  private computeQueryCoverage(query: string, content: string): number {
    const queryTokens = this.tokenize(query);
    const contentTokens = this.tokenize(content);
    const contentSet = new Set(contentTokens);

    const covered = queryTokens.filter((token) => contentSet.has(token)).length;
    return queryTokens.length > 0 ? covered / queryTokens.length : 0;
  }

  /**
   * Check if chunk looks truncated
   */
  private looksLikeTruncated(content: string): boolean {
    // Check for common truncation patterns
    if (content.endsWith("...")) return true;
    if (content.endsWith("—")) return true;
    if (content.length > 3000 && !content.match(/[.!?]\s*$/)) return true;
    return false;
  }

  /**
   * Tokenize text
   */
  private tokenize(text: string): string[] {
    return (
      text
        .toLowerCase()
        .match(/\b[\w-]+\b/g)
        ?.filter((token) => token.length > 2) || []
    );
  }

  /**
   * Compute average quality score
   */
  private computeAverageQuality(chunks: RetrievedChunk[]): number {
    if (chunks.length === 0) return 0;
    const sum = chunks.reduce((acc, chunk) => acc + chunk.relevanceScore * 100, 0);
    return sum / chunks.length;
  }
}

export const validationAgentService = new ValidationAgentService();
