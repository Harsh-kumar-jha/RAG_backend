import { createHash } from "crypto";
import { config, logger } from "../../shared/config";
import { getQdrantClient } from "../../shared/utils";
import { cacheService } from "../cache";
import { RetrievedChunk } from "../chat/chat.interface";
import { QdrantPayload } from "../documents";
import { embeddingService } from "../embeddings/embedding.service";
import { HybridRetrievalFilters, HybridRetrievalResult } from "./retrieval.interface";

interface ScoredCandidate extends RetrievedChunk {
  vectorScore?: number;
  keywordScore?: number;
  fusedScore: number;
}

const normalizeValues = (values?: string[]): string[] =>
  Array.from(new Set((values || []).map((value) => value.trim()).filter(Boolean)));

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .match(/\b[\w-]+\b/g)
    ?.filter((token) => token.length > 2) || [];

const stableKey = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export class RetrievalService {
  private readonly cacheTtlMs = Math.max(1, config.cache.ttlSeconds) * 1000;

  async hybridSearch(
    query: string,
    topK = config.rag.topK,
    filters?: HybridRetrievalFilters
  ): Promise<HybridRetrievalResult> {
    const cacheKey = `retrieval:${ stableKey({ query, topK, filters }) }`;
    const cached = cacheService.get<HybridRetrievalResult>(cacheKey);
    if (cached) {
      return {
        ...cached,
        diagnostics: {
          ...cached.diagnostics,
          cacheHit: true,
        },
      };
    }

    const queryEmbedding = await cacheService.getOrSet(
      `embedding:${ stableKey({ query }) }`,
      this.cacheTtlMs,
      () => embeddingService.embedQuery(query)
    );

    const [vectorCandidates, keywordCandidates] = await Promise.all([
      embeddingService.searchSimilarChunks(queryEmbedding, Math.max(topK * 5, 50), filters),
      this.keywordSearch(query, Math.max(topK * 5, 50), filters),
    ]);

    const fused = this.fuseCandidates(vectorCandidates, keywordCandidates)
      .sort((a, b) => b.fusedScore - a.fusedScore)
      .slice(0, topK)
      .map((candidate) => ({
        ...candidate,
        relevanceScore: candidate.fusedScore,
        metadata: {
          ...candidate.metadata,
          vectorScore: candidate.vectorScore,
          keywordScore: candidate.keywordScore,
          fusedScore: candidate.fusedScore,
        },
      }));

    const result: HybridRetrievalResult = {
      chunks: fused,
      diagnostics: {
        vectorCandidates: vectorCandidates.length,
        keywordCandidates: keywordCandidates.length,
        fusedCandidates: fused.length,
        retrievalConsistency: this.calculateConsistency(vectorCandidates, keywordCandidates),
        cacheHit: false,
      },
    };

    logger.debug(
      `Hybrid retrieval: vector=${ vectorCandidates.length }, keyword=${ keywordCandidates.length }, fused=${ fused.length }`
    );

    return cacheService.set(cacheKey, result, this.cacheTtlMs);
  }

  private async keywordSearch(
    query: string,
    limit: number,
    filters?: HybridRetrievalFilters
  ): Promise<RetrievedChunk[]> {
    const candidates = await this.scrollPayloadCandidates(filters);
    const queryTerms = tokenize(query);
    if (!queryTerms.length) return [];

    return candidates
      .map((candidate) => ({
        ...candidate,
        relevanceScore: this.bm25Score(queryTerms, candidate.content, candidates),
      }))
      .filter((candidate) => candidate.relevanceScore > 0)
      .sort((a, b) => b.relevanceScore - a.relevanceScore)
      .slice(0, limit);
  }

  private async scrollPayloadCandidates(filters?: HybridRetrievalFilters): Promise<RetrievedChunk[]> {
    const client = getQdrantClient();
    const mustConditions: any[] = [];
    const documentTypes = normalizeValues(filters?.documentTypes);
    const tags = normalizeValues(filters?.tags);
    const documentIds = normalizeValues(filters?.documentIds);

    if (documentTypes.length) {
      mustConditions.push({ key: "documentType", match: { any: documentTypes } });
    }

    if (tags.length) {
      mustConditions.push({ key: "tags", match: { any: tags } });
    }

    if (documentIds.length) {
      mustConditions.push({ key: "documentId", match: { any: documentIds } });
    }

    const response = await client.scroll(config.qdrant.collectionName, {
      limit: config.retrieval.keywordCandidateLimit,
      with_payload: true,
      with_vector: false,
      ...(mustConditions.length ? { filter: { must: mustConditions } } : {}),
    });

    return (response.points || [])
      .filter((point: any) => point.payload?.content)
      .map((point: any) => this.toRetrievedChunk(point.id, point.payload as QdrantPayload, 0));
  }

  private fuseCandidates(
    vectorCandidates: RetrievedChunk[],
    keywordCandidates: RetrievedChunk[]
  ): ScoredCandidate[] {
    const byChunk = new Map<string, ScoredCandidate>();
    const vectorMax = Math.max(...vectorCandidates.map((chunk) => chunk.relevanceScore || 0), 1);
    const keywordMax = Math.max(...keywordCandidates.map((chunk) => chunk.relevanceScore || 0), 1);

    for (const chunk of vectorCandidates) {
      const key = chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`;
      const vectorScore = (chunk.relevanceScore || 0) / vectorMax;
      byChunk.set(key, {
        ...chunk,
        vectorScore,
        keywordScore: 0,
        fusedScore: vectorScore * config.retrieval.vectorWeight,
      });
    }

    for (const chunk of keywordCandidates) {
      const key = chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`;
      const keywordScore = (chunk.relevanceScore || 0) / keywordMax;
      const existing = byChunk.get(key);
      if (existing) {
        existing.keywordScore = keywordScore;
        existing.fusedScore = existing.vectorScore! * config.retrieval.vectorWeight + keywordScore * config.retrieval.keywordWeight;
      } else {
        byChunk.set(key, {
          ...chunk,
          vectorScore: 0,
          keywordScore,
          fusedScore: keywordScore * config.retrieval.keywordWeight,
        });
      }
    }

    return Array.from(byChunk.values());
  }

  private bm25Score(queryTerms: string[], text: string, corpus: RetrievedChunk[]): number {
    const terms = tokenize(text);
    if (!terms.length) return 0;

    const avgDocLength = corpus.reduce((sum, chunk) => sum + tokenize(chunk.content).length, 0) / Math.max(corpus.length, 1);
    const k1 = 1.5;
    const b = 0.75;
    let score = 0;

    for (const term of queryTerms) {
      const frequency = terms.filter((candidate) => candidate === term).length;
      if (!frequency) continue;

      const docsWithTerm = corpus.filter((chunk) => tokenize(chunk.content).includes(term)).length;
      const idf = Math.log(1 + (corpus.length - docsWithTerm + 0.5) / (docsWithTerm + 0.5));
      const denominator = frequency + k1 * (1 - b + b * (terms.length / Math.max(avgDocLength, 1)));
      score += idf * ((frequency * (k1 + 1)) / denominator);
    }

    return score;
  }

  private calculateConsistency(vectorCandidates: RetrievedChunk[], keywordCandidates: RetrievedChunk[]): number {
    if (!vectorCandidates.length || !keywordCandidates.length) return 0;

    const vectorIds = new Set(vectorCandidates.map((chunk) => chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`));
    const overlap = keywordCandidates.filter((chunk) =>
      vectorIds.has(chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`)
    ).length;

    return Math.round((overlap / Math.min(vectorCandidates.length, keywordCandidates.length)) * 100);
  }

  private toRetrievedChunk(vectorId: string | number, payload: QdrantPayload, relevanceScore: number): RetrievedChunk {
    return {
      documentId: payload.documentId,
      documentName: payload.documentName,
      documentType: payload.documentType,
      content: payload.content,
      pageNumber: payload.pageNumber,
      sheetName: payload.sheetName,
      rowNumber: payload.rowNumber,
      chunkIndex: payload.chunkIndex,
      relevanceScore,
      tags: payload.tags,
      metadata: payload.metadata,
      vectorId: String(vectorId),
      chunkId: payload.chunkId || `${ payload.documentId }:${ payload.chunkIndex }`,
      version: payload.version,
      uploadedAt: payload.uploadedAt,
      documentDate: payload.documentDate,
      trustScore: payload.trustScore,
    };
  }
}

export const retrievalService = new RetrievalService();
