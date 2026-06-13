import { config, logger } from "../../shared/config";
import { qdrantClientProvider } from "./client";
import { qdrantMetricsService } from "./metrics";
import { qdrantPayloadIndexManager } from "./payload-index-manager";

const getConfiguredVectors = (): Record<string, unknown> => {
  if (config.qdrant.useNamedVectors) {
    return {
      [config.qdrant.vectorName]: {
        size: config.qdrant.vectorSize,
        distance: "Cosine",
      },
    };
  }

  return {
    size: config.qdrant.vectorSize,
    distance: "Cosine",
  };
};

export class QdrantCollectionManager {
  async ensureCollection(): Promise<void> {
    const collectionName = config.qdrant.collectionName;

    try {
      const existing = await qdrantClientProvider.execute("collection_exists", (client) =>
        client.collectionExists(collectionName)
      );

      if (!existing.exists) {
        await this.createCollection(collectionName);
        await qdrantPayloadIndexManager.ensureIndexes(collectionName);
        logger.info(`Qdrant collection "${ collectionName }" created`);
        return;
      }

      await this.validateCollection(collectionName);
      await qdrantPayloadIndexManager.ensureIndexes(collectionName);
      logger.info(`Qdrant collection "${ collectionName }" already exists`);
    } catch (error) {
      const message = error instanceof Error ? error.stack || error.message : String(error);
      logger.error(`Failed to ensure Qdrant collection: ${ message }`);
      throw error;
    }
  }

  async getCollectionStats(): Promise<any> {
    const collection = await qdrantClientProvider.execute("get_collection", (client) =>
      client.getCollection(config.qdrant.collectionName)
    );

    qdrantMetricsService.setCollectionStats({
      vectorCount: Number((collection as any).vectors_count || (collection as any).points_count || 0),
      chunkCount: Number((collection as any).points_count || 0),
      indexSize: Number((collection as any).indexed_vectors_count || 0),
    });

    return collection;
  }

  private async createCollection(collectionName: string): Promise<void> {
    const createConfig: Record<string, unknown> = {
      vectors: getConfiguredVectors(),
      hnsw_config: {
        m: config.qdrant.hnswM,
        ef_construct: config.qdrant.hnswEfConstruct,
      },
      optimizers_config: {
        default_segment_number: config.qdrant.defaultSegmentNumber,
      },
      replication_factor: config.qdrant.replicationFactor,
      write_consistency_factor: config.qdrant.writeConsistencyFactor,
    };

    if (config.qdrant.enableSparseVectors) {
      createConfig.sparse_vectors = {
        [config.qdrant.sparseVectorName]: {},
      };
    }

    if (config.qdrant.quantizationEnabled) {
      createConfig.quantization_config = {
        scalar: {
          type: "int8",
          quantile: config.qdrant.quantizationQuantile,
          always_ram: config.qdrant.quantizationAlwaysRam,
        },
      };
    }

    await qdrantClientProvider.execute("create_collection", (client) =>
      client.createCollection(collectionName, createConfig as any)
    );
  }

  private async validateCollection(collectionName: string): Promise<void> {
    const collection = await qdrantClientProvider.execute("get_collection", (client) =>
      client.getCollection(collectionName)
    );
    const vectorsConfig = (collection.config?.params?.vectors as any);
    const existingVectorSize = typeof vectorsConfig?.size === "number"
      ? vectorsConfig.size
      : vectorsConfig?.[config.qdrant.vectorName]?.size;

    if (existingVectorSize && existingVectorSize !== config.qdrant.vectorSize) {
      throw new Error(
        `Qdrant collection "${ collectionName }" has vector size ${ existingVectorSize }, ` +
        `but QDRANT_VECTOR_SIZE is ${ config.qdrant.vectorSize }. ` +
        "Recreate the collection and reindex documents after changing embedding models."
      );
    }

    qdrantMetricsService.setCollectionStats({
      vectorCount: Number((collection as any).vectors_count || (collection as any).points_count || 0),
      chunkCount: Number((collection as any).points_count || 0),
      indexSize: Number((collection as any).indexed_vectors_count || 0),
    });
  }
}

export const qdrantCollectionManager = new QdrantCollectionManager();
