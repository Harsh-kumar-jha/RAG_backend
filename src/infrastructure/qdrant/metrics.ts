import { config } from "../../shared/config";
import { QdrantMetricsSnapshot, QdrantOperationName } from "./types";

class QdrantMetricsService {
  private readonly searchLatencies: number[] = [];
  private readonly operationCounts = new Map<string, number>();
  private readonly operationFailures = new Map<string, number>();
  private queryWindowStartedAt = Date.now();
  private successfulQueries = 0;
  private slowQueries = 0;
  private retrievalRecall = 0;
  private vectorCount = 0;
  private chunkCount = 0;
  private indexSize = 0;
  private circuitOpen = false;

  recordOperation(name: QdrantOperationName, latencyMs: number, failed = false): void {
    this.operationCounts.set(name, (this.operationCounts.get(name) || 0) + 1);

    if (failed) {
      this.operationFailures.set(name, (this.operationFailures.get(name) || 0) + 1);
      return;
    }

    if (name === "search_dense" || name === "scroll_payload") {
      this.successfulQueries += 1;
      this.searchLatencies.push(latencyMs);
      if (this.searchLatencies.length > 1000) this.searchLatencies.shift();
      if (latencyMs >= config.qdrant.slowQueryThresholdMs) this.slowQueries += 1;
    }
  }

  setCollectionStats(stats: {
    vectorCount?: number;
    chunkCount?: number;
    indexSize?: number;
  }): void {
    this.vectorCount = stats.vectorCount ?? this.vectorCount;
    this.chunkCount = stats.chunkCount ?? this.chunkCount;
    this.indexSize = stats.indexSize ?? this.indexSize;
  }

  setRetrievalRecall(value: number): void {
    this.retrievalRecall = Math.max(0, Math.min(1, value));
  }

  setCircuitOpen(value: boolean): void {
    this.circuitOpen = value;
  }

  snapshot(): QdrantMetricsSnapshot {
    const sorted = [...this.searchLatencies].sort((a, b) => a - b);
    const sum = sorted.reduce((total, value) => total + value, 0);
    const elapsedSeconds = Math.max((Date.now() - this.queryWindowStartedAt) / 1000, 1);
    const p95Index = sorted.length ? Math.ceil(sorted.length * 0.95) - 1 : 0;

    if (elapsedSeconds > 60) {
      this.queryWindowStartedAt = Date.now();
      this.successfulQueries = 0;
    }

    return {
      searchLatency: {
        count: sorted.length,
        avgMs: sorted.length ? Math.round(sum / sorted.length) : 0,
        p95Ms: sorted.length ? sorted[Math.max(0, p95Index)] : 0,
        slowQueries: this.slowQueries,
      },
      retrievalRecall: this.retrievalRecall,
      vectorCount: this.vectorCount,
      chunkCount: this.chunkCount,
      indexSize: this.indexSize,
      queryThroughput: Number((this.successfulQueries / elapsedSeconds).toFixed(2)),
      operationCounts: Object.fromEntries(this.operationCounts),
      operationFailures: Object.fromEntries(this.operationFailures),
      circuitOpen: this.circuitOpen,
    };
  }
}

export const qdrantMetricsService = new QdrantMetricsService();
