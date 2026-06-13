import { createHash } from "crypto";
import { qdrantVectorRepository } from "../../infrastructure/qdrant";
import { config, logger } from "../../shared/config";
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

interface TokenizedCandidate {
  chunk: RetrievedChunk;
  terms: string[];
  termFrequencies: Map<string, number>;
}

interface KeywordCorpusStats {
  avgDocLength: number;
  docFrequency: Map<string, number>;
  totalDocuments: number;
}

const normalizeValues = (values?: string[]): string[] =>
  Array.from(new Set((values || []).map((value) => value.trim()).filter(Boolean)));

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .match(/\b[\w-]+\b/g)
    ?.filter((token) => token.length > 2) || [];

const normalizeText = (text: string): string =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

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
      config.retrieval.keywordEnabled
        ? this.keywordSearch(query, Math.max(topK * 5, 50), filters).catch((error) => {
          logger.warn(
            `Keyword retrieval failed; continuing with vector results only: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return [];
        })
        : Promise.resolve([]),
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
    const queryTerms = tokenize(query);
    if (!queryTerms.length) return [];

    const candidates = await this.scrollPayloadCandidates(filters, queryTerms);
    const tokenizedCandidates = candidates.map((candidate) => this.toTokenizedCandidate(candidate));
    const corpusStats = this.buildKeywordCorpusStats(tokenizedCandidates);

    return tokenizedCandidates
      .map((candidate) => ({
        ...candidate.chunk,
        relevanceScore: this.keywordRelevanceScore(query, queryTerms, candidate, corpusStats),
      }))
      .filter((candidate) => candidate.relevanceScore > 0)
      .sort((a, b) => b.relevanceScore - a.relevanceScore)
      .slice(0, limit);
  }

  private async scrollPayloadCandidates(
    filters: HybridRetrievalFilters | undefined,
    queryTerms: string[]
  ): Promise<RetrievedChunk[]> {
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

    const candidates: RetrievedChunk[] = [];
    let offset: any = undefined;
    const pageLimit = Math.max(1, Math.min(config.retrieval.keywordPageSize, config.retrieval.keywordCandidateLimit));
    const maxPages = Math.max(1, config.retrieval.keywordMaxPages);
    let pagesRead = 0;

    const shouldConditions = this.buildTextSearchConditions(queryTerms);
    const filter = {
      ...(mustConditions.length ? { must: mustConditions } : {}),
      ...(shouldConditions.length ? { should: shouldConditions } : {}),
    };

    do {
      const response = await qdrantVectorRepository.scrollPayload<QdrantPayload>({
        limit: Math.min(pageLimit, config.retrieval.keywordCandidateLimit - candidates.length),
        offset,
        withPayload: true,
        withVector: false,
        ...((mustConditions.length || shouldConditions.length) ? { filter } : {}),
      });

      candidates.push(
        ...(response.points || [])
          .filter((point: any) => point.payload?.content)
          .map((point: any) => this.toRetrievedChunk(point.id, point.payload as QdrantPayload, 0))
      );

      offset = response.nextPageOffset;
      pagesRead += 1;
    } while (
      offset &&
      pagesRead < maxPages &&
      candidates.length < config.retrieval.keywordCandidateLimit
    );

    return candidates;
  }

  private buildTextSearchConditions(queryTerms: string[]): any[] {
    return Array.from(new Set(queryTerms))
      .slice(0, 8)
      .map((term) => ({
        key: "content",
        match: { text: term },
      }));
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
        fusedScore: vectorScore,
      });
    }

    for (const chunk of keywordCandidates) {
      const key = chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`;
      const keywordScore = (chunk.relevanceScore || 0) / keywordMax;
      const existing = byChunk.get(key);
      if (existing) {
        existing.keywordScore = keywordScore;
        const weightedScore = existing.vectorScore! * config.retrieval.vectorWeight + keywordScore * config.retrieval.keywordWeight;
        existing.fusedScore = Math.max(weightedScore, existing.vectorScore!, keywordScore);
      } else {
        byChunk.set(key, {
          ...chunk,
          vectorScore: 0,
          keywordScore,
          fusedScore: keywordScore,
        });
      }
    }

    return Array.from(byChunk.values());
  }

  private keywordRelevanceScore(
    query: string,
    queryTerms: string[],
    candidate: TokenizedCandidate,
    corpus: KeywordCorpusStats
  ): number {
    const bm25 = this.bm25Score(queryTerms, candidate, corpus);
    const normalizedQuery = normalizeText(query);
    const normalizedText = normalizeText(candidate.chunk.content);

    if (normalizedQuery.length >= 20 && normalizedText.includes(normalizedQuery)) {
      return bm25 + 100;
    }

    return bm25;
  }

  private bm25Score(
    queryTerms: string[],
    candidate: TokenizedCandidate,
    corpus: KeywordCorpusStats
  ): number {
    if (!candidate.terms.length) return 0;

    const k1 = 1.5;
    const b = 0.75;
    let score = 0;

    for (const term of queryTerms) {
      const frequency = candidate.termFrequencies.get(term) || 0;
      if (!frequency) continue;

      const docsWithTerm = corpus.docFrequency.get(term) || 0;
      const idf = Math.log(1 + (corpus.totalDocuments - docsWithTerm + 0.5) / (docsWithTerm + 0.5));
      const denominator = frequency + k1 * (1 - b + b * (candidate.terms.length / Math.max(corpus.avgDocLength, 1)));
      score += idf * ((frequency * (k1 + 1)) / denominator);
    }

    return score;
  }

  private toTokenizedCandidate(chunk: RetrievedChunk): TokenizedCandidate {
    const terms = tokenize(chunk.content);
    const termFrequencies = new Map<string, number>();
    for (const term of terms) {
      termFrequencies.set(term, (termFrequencies.get(term) || 0) + 1);
    }

    return { chunk, terms, termFrequencies };
  }

  private buildKeywordCorpusStats(candidates: TokenizedCandidate[]): KeywordCorpusStats {
    const docFrequency = new Map<string, number>();
    const totalTerms = candidates.reduce((sum, candidate) => sum + candidate.terms.length, 0);

    for (const candidate of candidates) {
      for (const term of new Set(candidate.terms)) {
        docFrequency.set(term, (docFrequency.get(term) || 0) + 1);
      }
    }

    return {
      avgDocLength: totalTerms / Math.max(candidates.length, 1),
      docFrequency,
      totalDocuments: candidates.length,
    };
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
