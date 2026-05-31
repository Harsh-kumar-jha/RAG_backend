
import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config/config";
import { logger } from "../config/logger";

let qdrantClient: QdrantClient | null = null;

export const getQdrantClient = (): QdrantClient => {
  if (!qdrantClient) {
    qdrantClient = new QdrantClient({
      url: config.qdrant.url,
      timeout: config.qdrant.timeoutMs,
    });
  }
  return qdrantClient;
};

export const ensureCollection = async (): Promise<void> => {
  const client = getQdrantClient();
  const collectionName = config.qdrant.collectionName;

  try {
    const existing = await client.collectionExists(collectionName);

    if (!existing.exists) {
      await client.createCollection(collectionName, {
        vectors: {
          size: config.qdrant.vectorSize,
          distance: "Cosine",
        },
        optimizers_config: {
          default_segment_number: 2,
        },
        replication_factor: 1,
      });

      // Create payload indexes for efficient filtering
      await client.createPayloadIndex(collectionName, {
        field_name: "documentId",
        field_schema: "keyword",
      });

      await client.createPayloadIndex(collectionName, {
        field_name: "documentType",
        field_schema: "keyword",
      });

      await client.createPayloadIndex(collectionName, {
        field_name: "tags",
        field_schema: "keyword",
      });

      logger.info(`Qdrant collection "${ collectionName }" created`);
    } else {
      logger.info(`Qdrant collection "${ collectionName }" already exists`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    logger.error(`Failed to ensure Qdrant collection: ${ message }`);
    throw error;
  }
};

export const deleteDocumentVectors = async (documentId: string): Promise<void> => {
  const client = getQdrantClient();
  await client.delete(config.qdrant.collectionName, {
    filter: {
      must: [{ key: "documentId", match: { value: documentId } }],
    },
  });
};

export const getCollectionStats = async () => {
  const client = getQdrantClient();
  return client.getCollection(config.qdrant.collectionName);
};
