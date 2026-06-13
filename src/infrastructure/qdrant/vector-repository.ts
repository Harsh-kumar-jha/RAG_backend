import { config } from "../../shared/config";
import { qdrantClientProvider } from "./client";
import {
  DenseSearchRequest,
  EnterpriseQdrantPayload,
  ScrollPayloadRequest,
  ScrollPayloadResult,
  VectorPoint,
  VectorSearchResult,
} from "./types";

const toStoredVector = (vector: number[]): number[] | Record<string, number[]> =>
  config.qdrant.useNamedVectors
    ? { [config.qdrant.vectorName]: vector }
    : vector;

const toSearchVector = (vector: number[]): number[] | Record<string, unknown> =>
  config.qdrant.useNamedVectors
    ? { name: config.qdrant.vectorName, vector }
    : vector;

export class QdrantVectorRepository {
  async upsertPoints(points: VectorPoint[], wait = false): Promise<void> {
    if (!points.length) return;

    await qdrantClientProvider.execute("upsert_points", (client) =>
      client.upsert(config.qdrant.collectionName, {
        wait,
        points: points.map((point) => ({
          id: point.id,
          vector: toStoredVector(point.vector),
          payload: point.payload,
        })),
      } as any)
    );
  }

  async searchDense<TPayload = EnterpriseQdrantPayload>(
    request: DenseSearchRequest
  ): Promise<Array<VectorSearchResult<TPayload>>> {
    const searchParams: Record<string, unknown> = {
      vector: toSearchVector(request.vector),
      limit: request.limit,
      with_payload: request.withPayload ?? true,
      with_vector: request.withVector ?? false,
    };

    if (request.filter) searchParams.filter = request.filter;
    if (typeof request.scoreThreshold === "number") searchParams.score_threshold = request.scoreThreshold;

    const results = await qdrantClientProvider.execute("search_dense", (client) =>
      client.search(config.qdrant.collectionName, searchParams as any)
    );

    return (results as any[]).map((result) => ({
      id: result.id,
      score: result.score,
      payload: result.payload as TPayload | undefined,
    }));
  }

  async scrollPayload<TPayload = EnterpriseQdrantPayload>(
    request: ScrollPayloadRequest
  ): Promise<ScrollPayloadResult<TPayload>> {
    const response = await qdrantClientProvider.execute("scroll_payload", (client) =>
      client.scroll(config.qdrant.collectionName, {
        limit: request.limit,
        offset: request.offset,
        with_payload: request.withPayload ?? true,
        with_vector: request.withVector ?? false,
        ...(request.filter ? { filter: request.filter } : {}),
      } as any)
    );

    return {
      points: ((response as any).points || []).map((point: any) => ({
        id: point.id,
        payload: point.payload as TPayload | undefined,
      })),
      nextPageOffset: (response as any).next_page_offset,
    };
  }

  async deleteByDocumentId(documentId: string): Promise<void> {
    await qdrantClientProvider.execute("delete_points", (client) =>
      client.delete(config.qdrant.collectionName, {
        filter: {
          must: [{ key: "documentId", match: { value: documentId } }],
        },
      })
    );
  }

  async resolveParentChunks<TPayload extends { parentChunkId?: string; content?: string } = EnterpriseQdrantPayload>(
    childPayloads: TPayload[],
    limit = 50
  ): Promise<TPayload[]> {
    const parentIds = Array.from(new Set(
      childPayloads
        .map((payload) => payload.parentChunkId)
        .filter((value): value is string => Boolean(value))
    ));

    if (!parentIds.length) return childPayloads;

    const response = await this.scrollPayload<TPayload>({
      limit: Math.max(limit, parentIds.length),
      filter: {
        must: [{ key: "chunkId", match: { any: parentIds } }],
      },
    });

    const parents = response.points
      .map((point) => point.payload)
      .filter((payload): payload is TPayload => Boolean(payload?.content));

    return parents.length ? parents : childPayloads;
  }
}

export const qdrantVectorRepository = new QdrantVectorRepository();
