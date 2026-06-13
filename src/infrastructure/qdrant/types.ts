export type QdrantOperationName =
  | "collection_exists"
  | "create_collection"
  | "get_collection"
  | "create_payload_index"
  | "upsert_points"
  | "search_dense"
  | "scroll_payload"
  | "delete_points"
  | "health_check";

export interface EnterpriseQdrantPayload {
  documentId?: string;
  chunkId?: string;
  parentChunkId?: string;
  sourceFile?: string;
  pageNumber?: number;
  sectionTitle?: string;
  documentType?: string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
  content?: string;
  [key: string]: unknown;
}

export interface VectorPoint<TPayload = EnterpriseQdrantPayload> {
  id: string | number;
  vector: number[];
  payload: TPayload;
}

export interface DenseSearchRequest {
  vector: number[];
  limit: number;
  filter?: Record<string, unknown>;
  scoreThreshold?: number;
  withPayload?: boolean;
  withVector?: boolean;
}

export interface VectorSearchResult<TPayload = EnterpriseQdrantPayload> {
  id: string | number;
  score: number;
  payload?: TPayload;
}

export interface ScrollPayloadRequest {
  limit: number;
  offset?: string | number | Record<string, unknown>;
  filter?: Record<string, unknown>;
  withPayload?: boolean;
  withVector?: boolean;
}

export interface ScrollPayloadResult<TPayload = EnterpriseQdrantPayload> {
  points: Array<{
    id: string | number;
    payload?: TPayload;
  }>;
  nextPageOffset?: string | number | Record<string, unknown>;
}

export interface QdrantHealthStatus {
  ok: boolean;
  collectionName: string;
  vectorSize?: number;
  pointsCount?: number;
  vectorsCount?: number;
  indexedVectorsCount?: number;
  latencyMs: number;
  error?: string;
}

export interface QdrantMetricsSnapshot {
  searchLatency: {
    count: number;
    avgMs: number;
    p95Ms: number;
    slowQueries: number;
  };
  retrievalRecall: number;
  vectorCount: number;
  chunkCount: number;
  indexSize: number;
  queryThroughput: number;
  operationCounts: Record<string, number>;
  operationFailures: Record<string, number>;
  circuitOpen: boolean;
}
