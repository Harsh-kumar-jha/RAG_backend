/**
 * Reflection Agent Service
 * Analyzes answer quality and detects gaps/issues
 */

import { config, logger } from "../../shared/config";
import { providerService } from "../ai-providers";
import { AdvisoryResponse } from "../chat/chat.interface";
import { ReflectionResult } from "./agents.interface";

export class ReflectionAgentService {
  /**
   * Reflect on answer quality and identify issues
   */
  async reflect(query: string, answer: AdvisoryResponse): Promise<ReflectionResult> {
    if (!config.agents.reflectionAgent.enabled) {
      return this.createDefaultReflection(query, answer);
    }

    try {
      const reflection = await this.performLLMReflection(query, answer);
      return reflection;
    } catch (error) {
      logger.warn(`Reflection agent failed: ${ error instanceof Error ? error.message : String(error) }`);
      return this.createDefaultReflection(query, answer);
    }
  }

  /**
   * Perform LLM-based reflection
   */
  private async performLLMReflection(query: string, answer: AdvisoryResponse): Promise<ReflectionResult> {
    // Fix: generateJson expects a single string prompt, not a messages array.
    // Merge the system instruction into the prompt string.
    const prompt = `You are a quality assurance agent for a customs/compliance advisory system. Analyze answer quality critically. Return only valid JSON.

ORIGINAL_QUERY: "${ query }"

GENERATED_ANSWER:
${ answer.shortAnswer }

REASONING:
${ answer.reasoning }

RISK_FLAGS: ${ (answer.riskFlags || []).join(", ") }

Analyze the answer quality:
1. Are there missing facts or important information?
2. Are there claims not supported by context?
3. Are there internal contradictions?
4. What gaps exist in the answer?

Return JSON: {
  "quality": "high|medium|low",
  "missingFacts": ["string"],
  "unsupportedClaims": ["string"],
  "contradictions": ["string"],
  "gaps": ["string"],
  "shouldRetry": boolean,
  "retryStrategy": "expand_context|rewrite_query|adjust_parameters|null",
  "confidence": number (0-100)
}`;

    try {
      const response = await providerService.generateJson(
        config.optimizationLlm.queryModel,
        prompt,
        config.optimizationLlm.timeoutMs
      );

      const parsed = this.parseReflectionResponse(response);

      const shouldRetry =
        config.agents.reflectionAgent.retryOnLowQuality &&
        parsed.quality === "low" &&
        config.agents.reflectionAgent.maxRetries > 0;

      return {
        answerQuality: parsed.quality || "medium",
        missingFacts: parsed.missingFacts || [],
        unsupportedClaims: parsed.unsupportedClaims || [],
        contradictions: parsed.contradictions || [],
        gaps: parsed.gaps || [],
        shouldRetry,
        retryStrategy: shouldRetry ? parsed.retryStrategy : undefined,
        confidence: Math.min(100, Math.max(0, parsed.confidence || 70)),
      };
    } catch (error) {
      logger.error(`LLM reflection failed: ${ error instanceof Error ? error.message : String(error) }`);
      return this.createDefaultReflection(query, answer);
    }
  }

  /**
   * Parse reflection response
   */
  private parseReflectionResponse(response: string): any {
    try {
      return JSON.parse(response);
    } catch {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return {};
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {
        return {};
      }
    }
  }

  /**
   * Create default reflection (heuristic)
   */
  private createDefaultReflection(query: string, answer: AdvisoryResponse): ReflectionResult {
    const hasManyRiskFlags = (answer.riskFlags || []).length > 2;
    const hasLowConfidence = answer.confidenceScore < 50;
    const hasShortAnswer = answer.shortAnswer.length < 100;

    const quality =
      hasManyRiskFlags || hasLowConfidence ? "low" : hasShortAnswer ? "medium" : "high";

    const shouldRetry =
      config.agents.reflectionAgent.retryOnLowQuality &&
      quality === "low" &&
      config.agents.reflectionAgent.maxRetries > 0;

    return {
      answerQuality: quality,
      missingFacts:
        hasShortAnswer && quality === "low" ? ["Answer appears incomplete or too brief"] : [],
      unsupportedClaims: (answer.riskFlags || []).filter((f) =>
        /unsupported|hallucination/.test(f)
      ),
      contradictions: [],
      gaps: hasLowConfidence ? ["Low confidence suggests gaps in answer"] : [],
      shouldRetry,
      retryStrategy: shouldRetry ? "expand_context" : undefined,
      confidence: 60,
    };
  }

  /**
   * Should answer be retried
   */
  shouldRetry(reflection: ReflectionResult, retryCount: number): boolean {
    if (!reflection.shouldRetry) return false;
    if (retryCount >= config.agents.reflectionAgent.maxRetries) return false;
    return true;
  }
}

export const reflectionAgentService = new ReflectionAgentService();