import { config } from "../../shared/config";
import { qdrantVectorRepository } from "./vector-repository";
import { EnterpriseQdrantPayload, VectorSearchResult } from "./types";

export interface HybridSearchRequest {
  query: string;
  denseVector: number[];
  limit: number;
  filters?: Record<string, unknown>;
  denseWeight?: number;
  keywordWeight?: number;
}

export interface HybridSearchResult<TPayload = EnterpriseQdrantPayload>
  extends VectorSearchResult<TPayload> {
  fusedScore: number;
  denseRank?: number;
  keywordRank?: number;
}

const sanitizeQuery = (query: string): string =>
  query.replace(/[^\p{L}\p{N}\s._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 1000);

export class QdrantHybridSearchService {
  async search<TPayload extends { chunkId?: string; content?: string } = EnterpriseQdrantPayload>(
    request: HybridSearchRequest
  ): Promise<Array<HybridSearchResult<TPayload>>> {
    const query = sanitizeQuery(request.query);
    const denseLimit = Math.max(request.limit * 5, 50);
    const denseResults = await qdrantVectorRepository.searchDense<TPayload>({
      vector: request.denseVector,
      limit: denseLimit,
      filter: request.filters,
    });

    const keywordResults = await this.keywordSearch<TPayload>(query, denseLimit, request.filters);
    return this.reciprocalRankFusion(
      denseResults,
      keywordResults,
      request.limit,
      request.denseWeight ?? config.retrieval.vectorWeight,
      request.keywordWeight ?? config.retrieval.keywordWeight
    );
  }

  private async keywordSearch<TPayload extends { content?: string }>(
    query: string,
    limit: number,
    filters?: Record<string, unknown>
  ): Promise<Array<VectorSearchResult<TPayload>>> {
    const terms = Array.from(new Set(query.toLowerCase().match(/\b[\w-]+\b/g) || [])).slice(0, 8);
    if (!terms.length) return [];

    const response = await qdrantVectorRepository.scrollPayload<TPayload>({
      limit,
      filter: {
        ...(filters || {}),
        should: terms.map((term) => ({
          key: "content",
          match: { text: term },
        })),
      },
    });

    return response.points
      .filter((point) => point.payload?.content)
      .map((point, index) => ({
        id: point.id,
        score: 1 / (index + 1),
        payload: point.payload,
      }));
  }

  private reciprocalRankFusion<TPayload extends { chunkId?: string }>(
    denseResults: Array<VectorSearchResult<TPayload>>,
    keywordResults: Array<VectorSearchResult<TPayload>>,
    limit: number,
    denseWeight: number,
    keywordWeight: number
  ): Array<HybridSearchResult<TPayload>> {
    const k = 60;
    const byId = new Map<string, HybridSearchResult<TPayload>>();

    const add = (
      result: VectorSearchResult<TPayload>,
      rank: number,
      source: "dense" | "keyword",
      weight: number
    ) => {
      const id = String(result.payload?.chunkId || result.id);
      const existing = byId.get(id) || {
        ...result,
        fusedScore: 0,
      };
      existing.fusedScore += weight * (1 / (k + rank));
      if (source === "dense") existing.denseRank = rank;
      if (source === "keyword") existing.keywordRank = rank;
      byId.set(id, existing);
    };

    denseResults.forEach((result, index) => add(result, index + 1, "dense", denseWeight));
    keywordResults.forEach((result, index) => add(result, index + 1, "keyword", keywordWeight));

    return Array.from(byId.values())
      .sort((a, b) => b.fusedScore - a.fusedScore)
      .slice(0, limit);
  }
}

export const qdrantHybridSearchService = new QdrantHybridSearchService();
