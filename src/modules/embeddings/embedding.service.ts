import axios from "axios";
import { createHash } from "crypto";
import { config, logger } from "../../shared/config";
import { ChunkedDocument, getQdrantClient } from "../../shared/utils";
import { QdrantPayload } from "../documents";
import { ollamaModelService } from "../ollama";

const toDeterministicUuid = (input: string): string => {
  const hex = createHash("sha256").update(input).digest("hex").slice(0, 32);
  return `${ hex.slice(0, 8) }-${ hex.slice(8, 12) }-${ hex.slice(12, 16) }-${ hex.slice(16, 20) }-${ hex.slice(20) }`;
};

const formatIndexingError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.stack || error.message;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

export class EmbeddingService {
  private embeddingModelReady = false;

  private normalizeFilterValues(values?: string[]): string[] {
    return Array.from(new Set((values || []).map((value) => value.trim()).filter(Boolean)));
  }

  async indexDocumentChunks(
    documentId: string,
    documentName: string,
    documentType: string,
    tags: string[],
    chunks: ChunkedDocument[],
    documentMetadata?: {
      documentDate?: Date;
      effectiveFrom?: Date;
      version?: number;
      trustScore?: number;
    },
    onProgress?: (indexed: number, total: number) => void
  ): Promise<number> {
    const client = getQdrantClient();
    const upsertBatchSize = Math.max(1, config.ollama.indexUpsertBatchSize);
    let indexed = 0;
    let lastProgressUpdate = 0;

    await this.ensureEmbeddingModel();

    if (!chunks.length) {
      logger.warn(`No non-empty chunks produced for document ${ documentId }; skipping vector indexing`);
      return 0;
    }

    for (let i = 0; i < chunks.length; i += upsertBatchSize) {
      const batch = chunks.slice(i, i + upsertBatchSize);

      try {
        const texts = batch.map((c) => c.content);
        const embeddings = await this.embedTexts(texts);

        const points = batch.map((chunk, idx) => {
          const chunkId = `${ documentId }:${ chunk.chunkIndex }`;
          const payload: QdrantPayload = {
            documentId,
            documentName,
            documentType: documentType as any,
            chunkId,
            source: documentName,
            pageNumber: chunk.pageNumber,
            sheetName: chunk.sheetName,
            rowNumber: chunk.rowNumber,
            chunkIndex: chunk.chunkIndex,
            totalChunks: chunk.totalChunks,
            uploadedAt: new Date().toISOString(),
            documentDate: documentMetadata?.documentDate?.toISOString(),
            effectiveFrom: documentMetadata?.effectiveFrom?.toISOString(),
            version: documentMetadata?.version,
            trustScore: documentMetadata?.trustScore,
            tags,
            metadata: chunk.metadata,
            content: chunk.content,
          };

          return {
            id: toDeterministicUuid(chunkId),
            vector: embeddings[idx],
            payload: payload as Record<string, any>,
          };
        });

        await client.upsert(config.qdrant.collectionName, {
          wait: true,
          points,
        });

        indexed += batch.length;

        if (indexed - lastProgressUpdate >= upsertBatchSize || indexed === chunks.length) {
          onProgress?.(indexed, chunks.length);
          lastProgressUpdate = indexed;
          logger.info(`Indexed ${ indexed }/${ chunks.length } chunks for document ${ documentId }`);
        }
      } catch (error: any) {
        logger.error(`Error indexing batch at offset ${ i }: ${ formatIndexingError(error) }`);
        throw error;
      }
    }

    return indexed;
  }

  async embedQuery(query: string): Promise<number[]> {
    await this.ensureEmbeddingModel();
    const embeddings = await this.embedBatch([query]);
    return embeddings[0];
  }

  private async ensureEmbeddingModel(): Promise<void> {
    if (this.embeddingModelReady) {
      return;
    }

    await ollamaModelService.ensureModel(config.ollama.embeddingModel);
    this.embeddingModelReady = true;
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timeout: NodeJS.Timeout | undefined;

    try {
      return await Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async embedTexts(texts: string[]): Promise<number[][]> {
    const requestBatchSize = Math.max(1, config.ollama.embedBatchSize);
    const concurrency = Math.max(1, config.ollama.embedConcurrency);
    const batches: string[][] = [];

    for (let i = 0; i < texts.length; i += requestBatchSize) {
      batches.push(texts.slice(i, i + requestBatchSize));
    }

    const results: number[][][] = new Array(batches.length);
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < batches.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await this.embedBatch(batches[currentIndex]);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, batches.length) }, () => worker())
    );

    return results.flat();
  }

  private async embedBatch(texts: string[]): Promise<number[][]> {
    const response = await this.withTimeout(
      axios.post(
        `${ config.ollama.baseUrl }/api/embed`,
        {
          model: config.ollama.embeddingModel,
          input: texts,
          keep_alive: config.ollama.keepAlive,
        },
        {
          timeout: config.ollama.embedTimeoutMs,
        }
      ),
      config.ollama.embedTimeoutMs + 1000,
      `Embedding request timed out after ${ config.ollama.embedTimeoutMs }ms`
    );

    const embeddings = response.data?.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
      throw new Error(`Invalid Ollama embedding response for ${ texts.length } input(s)`);
    }

    for (const embedding of embeddings) {
      if (!Array.isArray(embedding) || embedding.length !== config.qdrant.vectorSize) {
        throw new Error(
          `Embedding dimension mismatch. Expected ${ config.qdrant.vectorSize }, got ${ Array.isArray(embedding) ? embedding.length : "invalid" }`
        );
      }
    }

    return embeddings;
  }

  async searchSimilarChunks(
    queryEmbedding: number[],
    topK: number = config.rag.topK,
    filters?: {
      documentTypes?: string[];
      tags?: string[];
      documentIds?: string[];
    }
  ) {
    const client = getQdrantClient();

    const mustConditions: any[] = [];

    const documentTypes = this.normalizeFilterValues(filters?.documentTypes);
    const tags = this.normalizeFilterValues(filters?.tags);
    const documentIds = this.normalizeFilterValues(filters?.documentIds);

    if (documentTypes.length) {
      mustConditions.push({
        key: "documentType",
        match: { any: documentTypes },
      });
    }

    if (tags.length) {
      mustConditions.push({
        key: "tags",
        match: { any: tags },
      });
    }

    if (documentIds.length) {
      mustConditions.push({
        key: "documentId",
        match: { any: documentIds },
      });
    }

    const searchParams: any = {
      vector: queryEmbedding,
      limit: Math.max(topK * 3, 20),
      with_payload: true,
      with_vector: false,
    };

    if (mustConditions.length > 0) {
      searchParams.filter = { must: mustConditions };
    }

    const results = await client.search(config.qdrant.collectionName, searchParams);

    const mapped = results
      .filter((r: any) => r.payload?.content)
      .map((r: any) => ({
        ...(r.payload as QdrantPayload),
        vectorId: r.id,
        chunkId: r.payload?.chunkId || `${ r.payload?.documentId }:${ r.payload?.chunkIndex }`,
        relevanceScore: r.score,
      }));

    const strongMatches = mapped.filter((result) => result.relevanceScore >= config.rag.scoreThreshold);
    const candidates = strongMatches.length >= topK ? strongMatches : mapped;

    if (!strongMatches.length && mapped.length) {
      logger.warn(
        `No retrieved chunks met RAG_SCORE_THRESHOLD=${ config.rag.scoreThreshold }; ` +
        `using top ${ Math.min(topK, mapped.length) } fallback chunk(s) for context`
      );
    }

    return candidates.slice(0, topK);
  }

  async deleteDocumentVectors(documentId: string): Promise<void> {
    const client = getQdrantClient();
    await client.delete(config.qdrant.collectionName, {
      filter: {
        must: [{ key: "documentId", match: { value: documentId } }],
      },
    });
    logger.info(`Deleted vectors for document: ${ documentId }`);
  }
}

export const embeddingService = new EmbeddingService();
