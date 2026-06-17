import { QdrantClient } from "@qdrant/js-client-rest";
import { config, logger } from "../../shared/config";
import { qdrantMetricsService } from "./metrics";
import { QdrantOperationName } from "./types";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isTransientError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return /timeout|aborted|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|5\d\d/i.test(message);
};

export class EnterpriseQdrantClient {
  private client: QdrantClient | null = null;
  private consecutiveFailures = 0;
  private circuitOpenedAt = 0;

  constructor(
    private readonly timeoutMs = config.qdrant.timeoutMs,
    private readonly clientName = "default"
  ) {}

  raw(): QdrantClient {
    if (!this.client) {
      const options: Record<string, unknown> = {
        url: config.qdrant.url,
        timeout: this.timeoutMs,
      };

      if (config.qdrant.apiKey) {
        options.apiKey = config.qdrant.apiKey;
      }

      this.client = new QdrantClient(options as any);
    }

    return this.client;
  }

  async execute<T>(operation: QdrantOperationName, action: (client: QdrantClient) => Promise<T>): Promise<T> {
    this.assertCircuitAllowsRequest();

    const maxAttempts = Math.max(1, config.qdrant.retries);
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const startedAt = Date.now();

      try {
        const result = await action(this.raw());
        this.recordSuccess(operation, Date.now() - startedAt);
        return result;
      } catch (error) {
        lastError = error;
        const latencyMs = Date.now() - startedAt;
        qdrantMetricsService.recordOperation(operation, latencyMs, true);

        if (attempt >= maxAttempts || !isTransientError(error)) {
          this.recordFailure();
          throw error;
        }

        const delayMs = Math.min(
          config.qdrant.retryBaseDelayMs * 2 ** (attempt - 1),
          5000
        );
        logger.warn(
          `Qdrant ${ this.clientName } ${ operation } failed on attempt ${ attempt }/${ maxAttempts }; retrying in ${ delayMs }ms: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        await sleep(delayMs);
      }
    }

    this.recordFailure();
    throw lastError;
  }

  private assertCircuitAllowsRequest(): void {
    const threshold = Math.max(1, config.qdrant.circuitBreakerFailureThreshold);
    const cooldownMs = Math.max(1000, config.qdrant.circuitBreakerCooldownMs);

    if (this.consecutiveFailures < threshold) {
      qdrantMetricsService.setCircuitOpen(false);
      return;
    }

    const elapsedMs = Date.now() - this.circuitOpenedAt;
    if (elapsedMs >= cooldownMs) {
      qdrantMetricsService.setCircuitOpen(false);
      return;
    }

    qdrantMetricsService.setCircuitOpen(true);
    throw new Error(`Qdrant circuit breaker is open; retry after ${ cooldownMs - elapsedMs }ms`);
  }

  private recordSuccess(operation: QdrantOperationName, latencyMs: number): void {
    this.consecutiveFailures = 0;
    this.circuitOpenedAt = 0;
    qdrantMetricsService.setCircuitOpen(false);
    qdrantMetricsService.recordOperation(operation, latencyMs);

    if (latencyMs >= config.qdrant.slowQueryThresholdMs) {
      logger.warn(`Slow Qdrant ${ this.clientName } ${ operation } completed in ${ latencyMs }ms`);
    }
  }

  private recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= config.qdrant.circuitBreakerFailureThreshold && !this.circuitOpenedAt) {
      this.circuitOpenedAt = Date.now();
      qdrantMetricsService.setCircuitOpen(true);
      logger.error(`Qdrant ${ this.clientName } circuit breaker opened after repeated failures`);
    }
  }
}

export const qdrantClientProvider = new EnterpriseQdrantClient(config.qdrant.timeoutMs, "default");
export const qdrantSearchClientProvider = new EnterpriseQdrantClient(config.qdrant.searchTimeoutMs, "search");
export const qdrantIndexingClientProvider = new EnterpriseQdrantClient(config.qdrant.indexingTimeoutMs, "indexing");
