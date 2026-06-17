/**
 * Reranker Service
 * Implements semantic reranking of retrieved chunks
 *
 * Supports multiple strategies:
 * 1. Heuristic: Fast, lightweight, similarity + BM25-like scoring
 * 2. Groq: Uses Groq LLM for semantic reranking
 * 3. Remote: Calls external reranker service
 */

import axios from "axios";
import { logger, config } from "../../shared/config";
import { providerService } from "../ai-providers";
import {
  RererankerInput,
  RererankerResult,
  RererankedChunk,
  RerankerServiceConfig,
} from "./confidence.interface";

interface BM25Context {
  avgDocLength: number;
  numDocs: number;
  k1: number;
  b: number;
}

export class RererankerService {
  private bm25Context: BM25Context = {
    avgDocLength: 0,
    numDocs: 0,
    k1: 1.5,
    b: 0.75,
  };

  /**
   * Rerank chunks using configured strategy
   */
  async rerank(input: RererankerInput): Promise<RererankerResult> {
    const strategy = config.confidence.reranker.type;

    logger.info(
      `Reranking ${ input.chunks.length } chunks using strategy: ${ strategy }`
    );

    switch (strategy) {
      case "groq":
        return this.rerankWithGroq(input);
      case "remote":
        return this.rerankWithRemote(input);
      case "heuristic":
      default:
        return this.rerankWithHeuristic(input);
    }
  }

  /**
   * Heuristic reranking: Fast, Node.js-native approach
   * Combines multiple signals:
   * - Query-chunk semantic similarity
   * - BM25-like term frequency scoring
   * - Position bias (earlier chunks scored higher when equal)
   */
  private async rerankWithHeuristic(input: RererankerInput): Promise<RererankerResult> {
    const { query, chunks, topK } = input;

    try {
      // Score each chunk
      const scoredChunks = await Promise.all(
        chunks.map(async (chunk, idx) => {
          const semanticScore = Math.min(100, Math.max(0, chunk.metadata.originalScore * 100));

          const bm25Score = this.calculateBM25Score(
            query,
            chunk.content
          );
          const coverageScore = this.calculateQueryCoverage(query, chunk.content) * 100;
          const exactPhraseBoost = this.hasExactPhrase(query, chunk.content) ? 20 : 0;

          const positionBias = Math.max(0, 1 - idx * 0.05);

          const combinedScore =
            semanticScore * 0.45 +
            bm25Score * 0.2 +
            coverageScore * 0.25 +
            positionBias * 10 +
            exactPhraseBoost;

          const normalizedScore = Math.min(100, combinedScore);

          return {
            ...chunk,
            rerankerScore: normalizedScore,
            rank: 0, // Will be set after sorting
          };
        })
      );

      // Sort by reranker score
      const ranked = scoredChunks
        .sort((a, b) => b.rerankerScore - a.rerankerScore)
        .slice(0, topK)
        .map((chunk, idx) => ({
          ...chunk,
          rank: idx + 1,
        }));

      const topForScore = ranked.slice(0, 5);
      const avgScore =
        topForScore.length > 0
          ? topForScore.reduce((sum, c) => sum + c.rerankerScore, 0) / topForScore.length
          : 0;

      logger.debug(
        `Heuristic reranking complete: kept ${ ranked.length }/${ chunks.length } ` +
        `(avg score: ${ avgScore.toFixed(2) })`
      );

      return {
        rankedChunks: ranked,
        rerankerScore: Math.min(100, avgScore),
      };
    } catch (error) {
      logger.error("Error in heuristic reranking:", error);
      throw error;
    }
  }

  /**
   * Rerank using Groq LLM
   * More accurate but slower than heuristic
   */
  private async rerankWithGroq(input: RererankerInput): Promise<RererankerResult> {
    const { query, chunks, topK } = input;

    try {
      const model = config.confidence.reranker.model || config.optimizationLlm.rerankerModel;

      // Create a prompt for relevance scoring
      const chunksList = chunks
        .map(
          (chunk, idx) =>
            `[${ idx + 1 }] ${ chunk.content.substring(0, 200) }...`
        )
        .join("\n\n");

      const prompt = `You are a relevance scorer for information retrieval.
Score each chunk's relevance to the query on a scale of 0-100.

Query: ${ query }

Chunks:
${ chunksList }

Respond ONLY with JSON array format (no markdown, no code blocks):
[{"index": 1, "score": 85}, {"index": 2, "score": 72}, ...]

Include all chunks in the response.`;

      const responseText = await providerService.generateJson(
        model,
        prompt,
        config.confidence.reranker.timeout || 30000
      );
      let scores: Array<{ index: number; score: number }> = [];

      try {
        scores = JSON.parse(responseText);
      } catch {
        // Fallback: extract numbers from response
        const matches = responseText.match(/{\s*"index":\s*(\d+),\s*"score":\s*(\d+)\s*}/g);
        if (matches) {
          scores = matches.map((m: string) => {
            const indexMatch = m.match(/"index":\s*(\d+)/);
            const scoreMatch = m.match(/"score":\s*(\d+)/);
            return {
              index: indexMatch ? parseInt(indexMatch[1]) - 1 : 0,
              score: scoreMatch ? parseInt(scoreMatch[1]) : 0,
            };
          });
        }
      }

      // Apply Groq scores and rank
      const scoredChunks = chunks.map((chunk, idx) => {
        const groqScore = scores.find((s) => s.index === idx)?.score || 50;
        return {
          ...chunk,
          rerankerScore: Math.min(100, groqScore),
          rank: 0,
        };
      });

      const ranked = scoredChunks
        .sort((a, b) => b.rerankerScore - a.rerankerScore)
        .slice(0, topK)
        .map((chunk, idx) => ({
          ...chunk,
          rank: idx + 1,
        }));

      const avgScore =
        ranked.length > 0
          ? ranked.reduce((sum, c) => sum + c.rerankerScore, 0) / ranked.length
          : 0;

      logger.info(
        `Groq reranking complete: kept ${ ranked.length }/${ chunks.length }`
      );

      return {
        rankedChunks: ranked,
        rerankerScore: Math.min(100, avgScore),
      };
    } catch (error) {
      logger.error("Error in Groq reranking:", error);
      // Fallback to heuristic
      return this.rerankWithHeuristic(input);
    }
  }

  /**
   * Rerank using remote reranker service
   */
  private async rerankWithRemote(input: RererankerInput): Promise<RererankerResult> {
    const endpoint = config.confidence.reranker.endpoint;

    if (!endpoint) {
      logger.warn(
        "Remote reranker endpoint not configured, falling back to heuristic"
      );
      return this.rerankWithHeuristic(input);
    }

    try {
      const response = await axios.post(
        endpoint,
        {
          query: input.query,
          documents: input.chunks.map((c) => c.content),
        },
        {
          timeout: config.confidence.reranker.timeout,
        }
      );

      const scores = response.data.scores || [];
      const scoredChunks = input.chunks.map((chunk, idx) => ({
        ...chunk,
        rerankerScore: Math.min(100, (scores[idx] || 0.5) * 100),
        rank: 0,
      }));

      const ranked = scoredChunks
        .sort((a, b) => b.rerankerScore - a.rerankerScore)
        .slice(0, input.topK)
        .map((chunk, idx) => ({
          ...chunk,
          rank: idx + 1,
        }));

      const avgScore =
        ranked.length > 0
          ? ranked.reduce((sum, c) => sum + c.rerankerScore, 0) / ranked.length
          : 0;

      return {
        rankedChunks: ranked,
        rerankerScore: Math.min(100, avgScore),
      };
    } catch (error) {
      logger.error("Error calling remote reranker:", error);
      // Fallback to heuristic
      return this.rerankWithHeuristic(input);
    }
  }

  /**
   * BM25-style scoring
   * Balances term frequency with query term rarity
   */
  private calculateBM25Score(query: string, text: string): number {
    const queryTerms = this.tokenize(query.toLowerCase());
    const textTerms = this.tokenize(text.toLowerCase());
    const textLength = textTerms.length;

    let score = 0;

    for (const term of queryTerms) {
      const termFrequency = textTerms.filter((t) => t === term).length;
      if (termFrequency === 0) continue;

      // BM25 formula
      const k1 = this.bm25Context.k1;
      const b = this.bm25Context.b;
      const avgDocLength = this.bm25Context.avgDocLength || 100;

      const bm25Component =
        (termFrequency * (k1 + 1)) /
        (termFrequency +
          k1 *
            (1 -
              b +
              b * (textLength / avgDocLength)));

      score += bm25Component;
    }

    return Math.min(100, score);
  }

  private calculateQueryCoverage(query: string, text: string): number {
    const queryTerms = Array.from(new Set(this.tokenize(query.toLowerCase())));
    if (!queryTerms.length) return 0;

    const textTerms = new Set(this.tokenize(text.toLowerCase()));
    const covered = queryTerms.filter((term) => textTerms.has(term)).length;
    return covered / queryTerms.length;
  }

  private hasExactPhrase(query: string, text: string): boolean {
    const normalizedQuery = query.toLowerCase().replace(/\s+/g, " ").trim();
    const normalizedText = text.toLowerCase().replace(/\s+/g, " ").trim();
    return normalizedQuery.length >= 20 && normalizedText.includes(normalizedQuery);
  }

  /**
   * Simple tokenization
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .match(/\b\w+\b/g)
      ?.filter((t) => t.length > 2) || [];
  }
}

export const rererankerService = new RererankerService();
