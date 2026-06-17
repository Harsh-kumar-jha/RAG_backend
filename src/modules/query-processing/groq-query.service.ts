import axios from "axios";
import { config, logger } from "../../shared/config";
import { cacheService } from "../cache";

interface GroqMessage {
  role: "system" | "user";
  content: string;
}

export class GroqQueryService {
  private readonly cacheTtlMs = Math.max(1, config.cache.ttlSeconds) * 1000;

  async complete(messages: GroqMessage[], model: string): Promise<string | null> {
    if (!config.optimizationLlm.enabled || !config.optimizationLlm.apiKey) {
      return null;
    }

    const cacheKey = `optimization-llm:${ model }:${ Buffer.from(JSON.stringify(messages)).toString("base64") }`;
    return cacheService.getOrSet(cacheKey, this.cacheTtlMs, async () => {
      try {
        const response = await axios.post(
          `${ config.optimizationLlm.baseUrl }/chat/completions`,
          {
            model,
            messages,
            temperature: 0.1,
          },
          {
            timeout: config.optimizationLlm.timeoutMs,
            headers: {
              Authorization: `Bearer ${ config.optimizationLlm.apiKey }`,
              "Content-Type": "application/json",
            },
          }
        );

        const content = response.data?.choices?.[0]?.message?.content;
        return typeof content === "string" ? content.trim() : null;
      } catch (error) {
        logger.warn(`Optimization LLM query processing skipped: ${ error instanceof Error ? error.message : String(error) }`);
        return null;
      }
    });
  }
}

export const groqQueryService = new GroqQueryService();
