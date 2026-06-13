import { config } from "../../shared/config";
import { qdrantClientProvider } from "./client";
import { QdrantHealthStatus } from "./types";

export class QdrantHealthCheckService {
  async check(): Promise<QdrantHealthStatus> {
    const startedAt = Date.now();

    try {
      const collection = await qdrantClientProvider.execute("health_check", (client) =>
        client.getCollection(config.qdrant.collectionName)
      );
      const vectorsConfig = (collection.config?.params?.vectors as any);
      const vectorSize = typeof vectorsConfig?.size === "number"
        ? vectorsConfig.size
        : vectorsConfig?.[config.qdrant.vectorName]?.size;

      return {
        ok: true,
        collectionName: config.qdrant.collectionName,
        vectorSize,
        pointsCount: Number((collection as any).points_count || 0),
        vectorsCount: Number((collection as any).vectors_count || 0),
        indexedVectorsCount: Number((collection as any).indexed_vectors_count || 0),
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        ok: false,
        collectionName: config.qdrant.collectionName,
        latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

export const qdrantHealthCheckService = new QdrantHealthCheckService();
