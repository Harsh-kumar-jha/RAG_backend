import { BaseMessage } from "@langchain/core/messages";
import axios from "axios";
import { Response } from "express";
import { config, logger } from "../../shared/config";
import { AdvisoryResponse, SourceReference } from "../chat/chat.interface";
import { advisoryRagService } from "./advisory-rag.service";
import { chatMemoryService } from "../chat-memory";
import { ollamaModelService } from "../ollama";
import { confidenceOrchestratorService } from "../confidence";
import { ConfidenceAnalyticsModel } from "../chat/confidence-analytics.model";

const extractChunkText = (chunk: unknown): string => {
  if (typeof chunk === "string") return chunk;
  if (chunk && typeof chunk === "object") {
    const content = (chunk as any).content ?? (chunk as any).text;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => typeof part === "string" ? part : part?.text || "")
        .join("");
    }
  }
  return "";
};

const toText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === "string" ? part : (part as any)?.text || "")
      .join("");
  }
  return "";
};

const toOllamaRole = (message: BaseMessage): "system" | "user" | "assistant" => {
  const type = typeof (message as any)._getType === "function" ? (message as any)._getType() : "";
  if (type === "system") return "system";
  if (type === "ai") return "assistant";
  return "user";
};

async function* streamNativeOllamaChat(
  model: string,
  messages: BaseMessage[],
  signal: AbortSignal
): AsyncGenerator<string> {
  const response = await axios.post(
    `${ config.ollama.baseUrl }/api/chat`,
    {
      model,
      stream: true,
      format: "json",
      keep_alive: config.ollama.keepAlive,
      messages: messages.map((message) => ({
        role: toOllamaRole(message),
        content: toText(message.content),
      })),
      options: {
        num_ctx: config.ollama.numCtx,
        num_predict: config.ollama.numPredict,
        temperature: 0.2,
        top_k: 40,
        top_p: 0.9,
        repeat_penalty: 1.1,
      },
    },
    {
      responseType: "stream",
      timeout: 0,
      signal,
    }
  );

  let buffer = "";

  for await (const data of response.data) {
    buffer += Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const payload = JSON.parse(trimmed);
      const content = payload?.message?.content;
      if (content) yield content;

      if (payload?.done) {
        return;
      }
    }
  }

  const trimmed = buffer.trim();
  if (trimmed) {
    const payload = JSON.parse(trimmed);
    const content = payload?.message?.content;
    if (content) yield content;
  }
}

export class StreamingAdvisoryService {
  private sendSSE(res: Response, event: string, data: any): boolean {
    if (res.destroyed || res.writableEnded) return false;
    res.write(`event: ${ event }\ndata: ${ JSON.stringify(data) }\n\n`);
    if (typeof (res as any).flush === "function") (res as any).flush();
    return true;
  }

  private close(res: Response): void {
    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }
  }

  async streamAdvisory(
    res: Response,
    query: string,
    sessionId: string,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] },
    clientSignal?: AbortSignal
  ): Promise<void> {
    const abortController = new AbortController();
    let abortReason: "client" | "timeout" | null = null;
    let timeoutPhase = "request";
    let streamIdleTimeout: NodeJS.Timeout | undefined;
    const resetStreamIdleTimeout = (phase = "model_stream") => {
      timeoutPhase = phase;
      if (streamIdleTimeout) clearTimeout(streamIdleTimeout);
      const timeoutMs = phase === "model_start"
        ? config.ollama.modelStartTimeoutMs
        : config.ollama.streamTimeoutMs;
      streamIdleTimeout = setTimeout(() => {
        abortReason = "timeout";
        abortController.abort();
      }, timeoutMs);
    };
    const forwardAbort = () => {
      abortReason = "client";
      abortController.abort();
    };
    clientSignal?.addEventListener("abort", forwardAbort, { once: true });

    let heartbeat: NodeJS.Timeout | undefined;
    let sourceReferences: SourceReference[] = [];
    let fullContent = "";
    let modelStartedAt = 0;
    let firstChunkAt = 0;

    try {
      this.sendSSE(res, "status", { message: "preparing_query" });
      const titledSession = await chatMemoryService.setInitialTitleFromQuery(sessionId, query);
      if (titledSession) {
        this.sendSSE(res, "session", {
          sessionId,
          title: titledSession.title,
        });
      }

      this.sendSSE(res, "status", { message: "retrieving_sources" });
      const prepared = await advisoryRagService.prepareQuery(query, sessionId, filters);
      sourceReferences = prepared.sourceReferences;
      this.sendSSE(res, "sources", {
        sources: sourceReferences,
        totalFound: sourceReferences.length,
        diagnostics: prepared.retrievalDiagnostics,
      });

      if (prepared.shouldRefuse) {
        const advisory: AdvisoryResponse = {
          shortAnswer: "Insufficient evidence found in uploaded documents.",
          reasoning: `Retrieval confidence ${ prepared.retrievalConfidence } is below the configured threshold ${ config.confidence.thresholds.final.minConfidence }.`,
          sourceReferences,
          alternateViews: [],
          riskFlags: ["Insufficient retrieved evidence"],
          confidenceScore: prepared.retrievalConfidence / 100,
          humanReviewRequired: true,
          queryType: "general",
        };

        this.sendSSE(res, "advisory", { advisory });
        this.sendSSE(res, "confidence", {
          score: prepared.retrievalConfidence,
          label: "low_confidence",
          retrievalScore: prepared.retrievalConfidence,
          rerankerScore: 0,
          groundednessScore: 0,
          sources: sourceReferences,
          groundedness: {
            isGrounded: false,
            hallucinations: [],
            supportedClaims: [],
          },
        });

        await chatMemoryService.persistTurn({
          sessionId,
          query,
          advisory,
          retrievedChunks: prepared.retrievedChunks.map((chunk) => ({
            vectorId: chunk.vectorId || "",
            chunkId: chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`,
            documentId: chunk.documentId,
            chunkIndex: chunk.chunkIndex,
          })),
          isFirstMessage: prepared.isFirstMessage,
        });

        this.sendSSE(res, "complete", { sessionId, complete: true, refused: true });
        return;
      }

      heartbeat = setInterval(() => {
        this.sendSSE(res, "status", { message: "waiting_for_model" });
      }, 15000);

      const modelName = config.ollama.chatModel;

      if (!modelName) {
        throw new Error("No Ollama chat model configured. Please set OLLAMA_CHAT_MODEL in .env");
      }

      try {
        this.sendSSE(res, "status", { message: "checking_chat_model", model: modelName });
        await ollamaModelService.ensureModel(modelName);
        this.sendSSE(res, "status", { message: "using_chat_model", model: modelName });

        resetStreamIdleTimeout("model_start");
        modelStartedAt = Date.now();
        const stream = streamNativeOllamaChat(modelName, prepared.messages as BaseMessage[], abortController.signal);

        for await (const chunk of stream) {
          resetStreamIdleTimeout();
          const content = extractChunkText(chunk);
          if (!content) continue;
          if (!firstChunkAt) {
            firstChunkAt = Date.now();
            logger.info(`First advisory model chunk for session ${ sessionId } after ${ firstChunkAt - modelStartedAt }ms`);
          }
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = undefined;
          }
          fullContent += content;
          this.sendSSE(res, "chunk", { content });
        }
        if (streamIdleTimeout) {
          clearTimeout(streamIdleTimeout);
          streamIdleTimeout = undefined;
        }
      } catch (error) {
        throw error;
      }

      const advisory = advisoryRagService.parseAdvisory(fullContent, sourceReferences);
      if (advisory.confidenceScore * 100 < config.confidence.thresholds.final.minConfidence) {
        advisory.shortAnswer = "Insufficient evidence found in uploaded documents.";
        advisory.reasoning = `Answer confidence ${ Math.round(advisory.confidenceScore * 100) } is below the configured threshold ${ config.confidence.thresholds.final.minConfidence }.`;
        advisory.humanReviewRequired = true;
        advisory.riskFlags = Array.from(new Set([...(advisory.riskFlags || []), "Insufficient evidence threshold"]));
      }
      this.sendSSE(res, "advisory", { advisory });

      // Calculate confidence scores if enabled
      if (config.confidence.enabled) {
        try {
          this.sendSSE(res, "status", { message: "calculating_confidence" });
          const enrichedResponse = await confidenceOrchestratorService.scoreAnswer({
            query,
            answer: advisory,
            retrievedChunks: prepared.retrievedChunks,
            startTime: Date.now() - (firstChunkAt - modelStartedAt),
          });

          this.sendSSE(res, "confidence", {
            score: enrichedResponse.confidence,
            label: enrichedResponse.confidenceLabel,
            retrievalScore: enrichedResponse.retrievalScore,
            rerankerScore: enrichedResponse.rerankerScore,
            groundednessScore: enrichedResponse.groundednessScore,
            sources: enrichedResponse.sources,
            groundedness: enrichedResponse.groundedness,
          });

          // Store confidence analytics
          try {
            await ConfidenceAnalyticsModel.create({
              sessionId,
              messageId: sessionId, // Could be derived from message ID
              query,
              finalConfidence: enrichedResponse.confidence,
              confidenceLabel: enrichedResponse.confidenceLabel,
              retrievalScore: enrichedResponse.retrievalScore,
              rerankerScore: enrichedResponse.rerankerScore,
              groundednessScore: enrichedResponse.groundednessScore,
              hallucinations: enrichedResponse.groundedness.hallucinations,
              supportedClaims: enrichedResponse.groundedness.supportedClaims,
              processingTimeMs: enrichedResponse.metadata.processingTimeMs,
            });
          } catch (analyticsError) {
            logger.warn("Failed to store confidence analytics:", analyticsError);
          }
        } catch (confidenceError) {
          logger.error("Confidence scoring failed, continuing without scores:", confidenceError);
          this.sendSSE(res, "confidence", {
            error: "Confidence scoring failed",
            score: 50,
          });
        }
      }

      const updatedSession = await chatMemoryService.persistTurn({
        sessionId,
        query,
        advisory,
        retrievedChunks: prepared.retrievedChunks.map((chunk) => ({
          vectorId: chunk.vectorId || "",
          chunkId: chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`,
          documentId: chunk.documentId,
          chunkIndex: chunk.chunkIndex,
        })),
        isFirstMessage: prepared.isFirstMessage,
      });

      this.sendSSE(res, "complete", {
        sessionId,
        title: updatedSession?.title,
        messageCount: updatedSession?.messageCount || 2,
        complete: true,
      });
    } catch (error: any) {
      const aborted = error?.name === "AbortError" || error?.name === "CanceledError" || error?.code === "ERR_CANCELED";
      if (aborted) {
        if (abortReason === "timeout") {
          const timeoutMs = timeoutPhase === "model_start"
            ? config.ollama.modelStartTimeoutMs
            : config.ollama.streamTimeoutMs;
          logger.warn(
            `Advisory stream timed out for session ${ sessionId } after ` +
            `${ timeoutMs }ms without model activity during ${ timeoutPhase }`
          );
          this.sendSSE(res, "error", {
            message: timeoutPhase === "model_start"
              ? "Ollama did not emit the first model token before the startup timeout"
              : "Model stream timed out before completion",
            phase: timeoutPhase,
          });
          this.sendSSE(res, "complete", { sessionId, complete: true, failed: true, reason: "timeout", phase: timeoutPhase });
        } else {
          logger.info(`Advisory stream aborted by client for session ${ sessionId }`);
          this.sendSSE(res, "aborted", { message: "Stream aborted by client" });
        }
      } else {
        logger.error(`Advisory stream failed for session ${ sessionId }: ${ error.stack || error.message }`);
        const advisory: AdvisoryResponse = {
          shortAnswer: "Unable to complete advisory generation.",
          reasoning: error?.message || "Unknown streaming failure",
          sourceReferences,
          alternateViews: [],
          riskFlags: ["Streaming or model error - human review required"],
          confidenceScore: 0.1,
          humanReviewRequired: true,
          queryType: "general",
        };
        this.sendSSE(res, "error", { message: error?.message || "Advisory generation failed" });
        this.sendSSE(res, "advisory", { advisory });
        this.sendSSE(res, "complete", { sessionId, complete: true, failed: true });
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (streamIdleTimeout) clearTimeout(streamIdleTimeout);
      clientSignal?.removeEventListener("abort", forwardAbort);
      this.close(res);
    }
  }
}

export const streamingAdvisoryService = new StreamingAdvisoryService();
