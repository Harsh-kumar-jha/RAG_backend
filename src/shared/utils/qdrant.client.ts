import { QdrantClient } from "@qdrant/js-client-rest";
import {
  qdrantClientProvider,
  qdrantCollectionManager,
  qdrantHealthCheckService,
  qdrantMetricsService,
  qdrantVectorRepository,
} from "../../infrastructure/qdrant";

export const getQdrantClient = (): QdrantClient => qdrantClientProvider.raw();

export const ensureCollection = async (): Promise<void> => {
  await qdrantCollectionManager.ensureCollection();
};

export const deleteDocumentVectors = async (documentId: string): Promise<void> => {
  await qdrantVectorRepository.deleteByDocumentId(documentId);
};

export const getCollectionStats = async () => qdrantCollectionManager.getCollectionStats();

export const getQdrantHealth = async () => qdrantHealthCheckService.check();

export const getQdrantMetrics = () => qdrantMetricsService.snapshot();
