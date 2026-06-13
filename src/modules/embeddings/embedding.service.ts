import { createHash } from "crypto";
import { qdrantVectorRepository } from "../../infrastructure/qdrant";
import { config, logger } from "../../shared/config";
import { ChunkedDocument } from "../../shared/utils";
import { QdrantPayload } from "../documents";
import { providerService } from "../ai-providers";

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

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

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
    const upsertBatchSize = Math.max(1, config.embeddings.indexUpsertBatchSize);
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
        const texts = batch.map((c) => this.prefixPassage(c.content));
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

        await this.upsertPointsWithRetry(points);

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
    const embeddings = await this.embedBatch([this.prefixQuery(query)]);
    return embeddings[0];
  }

  private async ensureEmbeddingModel(): Promise<void> {
    if (this.embeddingModelReady) {
      return;
    }

    await providerService.warmEmbeddingModel();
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
    const requestBatchSize = Math.max(1, config.embeddings.batchSize);
    const concurrency = Math.max(1, config.embeddings.concurrency);
    const uniqueTexts = Array.from(new Set(texts));
    const textToEmbedding = new Map<string, number[]>();
    const batches: string[][] = [];

    for (let i = 0; i < uniqueTexts.length; i += requestBatchSize) {
      batches.push(uniqueTexts.slice(i, i + requestBatchSize));
    }

    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < batches.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        const batch = batches[currentIndex];
        const embeddings = await this.embedBatch(batch);
        batch.forEach((text, idx) => {
          textToEmbedding.set(text, embeddings[idx]);
        });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, batches.length) }, () => worker())
    );

    return texts.map((text) => {
      const embedding = textToEmbedding.get(text);
      if (!embedding) throw new Error("Failed to map embedding result back to input text");
      return embedding;
    });
  }

  private async upsertPointsWithRetry(points: Array<{ id: string; vector: number[]; payload: Record<string, any> }>): Promise<void> {
    const maxAttempts = Math.max(1, config.embeddings.upsertRetries);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await qdrantVectorRepository.upsertPoints(points, false);
        return;
      } catch (error) {
        const isLastAttempt = attempt === maxAttempts;
        if (isLastAttempt) {
          if (points.length > 1) {
            const midpoint = Math.ceil(points.length / 2);
            logger.warn(
              `Qdrant upsert failed after ${ maxAttempts } attempts for ${ points.length } points; ` +
              "splitting batch and retrying halves"
            );
            await this.upsertPointsWithRetry(points.slice(0, midpoint));
            await this.upsertPointsWithRetry(points.slice(midpoint));
            return;
          }

          throw error;
        }

        const delayMs = config.embeddings.upsertRetryDelayMs * attempt;
        logger.warn(
          `Qdrant upsert failed for ${ points.length } points on attempt ${ attempt }/${ maxAttempts }; ` +
          `retrying in ${ delayMs }ms: ${ formatIndexingError(error) }`
        );
        await sleep(delayMs);
      }
    }
  }

  private async embedBatch(texts: string[]): Promise<number[][]> {
    const embeddings = await this.withTimeout(
      providerService.embedTexts(texts, config.embeddings.timeoutMs),
      config.embeddings.timeoutMs + 1000,
      `Embedding request timed out after ${ config.embeddings.timeoutMs }ms`
    );

    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
      throw new Error(`Invalid Hugging Face embedding response for ${ texts.length } input(s)`);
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

  private prefixQuery(query: string): string {
    const trimmed = query.trim();
    return trimmed.startsWith(config.embeddings.queryPrefix)
      ? trimmed
      : `${ config.embeddings.queryPrefix }${ trimmed }`;
  }

  private prefixPassage(passage: string): string {
    const trimmed = passage.trim();
    return trimmed.startsWith(config.embeddings.passagePrefix)
      ? trimmed
      : `${ config.embeddings.passagePrefix }${ trimmed }`;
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

    const results = await qdrantVectorRepository.searchDense<QdrantPayload>({
      vector: queryEmbedding,
      limit: Math.max(topK * 3, 20),
      withPayload: true,
      withVector: false,
      ...(mustConditions.length > 0 ? { filter: { must: mustConditions } } : {}),
    });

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
    await qdrantVectorRepository.deleteByDocumentId(documentId);
    logger.info(`Deleted vectors for document: ${ documentId }`);
  }
}

export const embeddingService = new EmbeddingService();
