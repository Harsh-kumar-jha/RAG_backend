/**
 * Query Agent Service
 * Analyzes user queries to understand intent, complexity, and requirements
 */

import { config, logger } from "../../shared/config";
import { providerService } from "../ai-providers";
import { QueryAnalysis, QueryPlan } from "./agents.interface";

export class QueryAgentService {
  /**
   * Analyze user query for intent, entities, and complexity
   */
  async analyze(query: string): Promise<QueryAnalysis> {
    const startTime = Date.now();

    if (!config.agents.queryAgent.enabled) {
      return this.createDefaultAnalysis(query);
    }

    try {
      const analysis = await this.performLLMAnalysis(query);
      logger.debug(`Query analysis complete in ${ Date.now() - startTime }ms`);
      return analysis;
    } catch (error) {
      logger.warn(`Query agent analysis failed: ${ error instanceof Error ? error.message : String(error) }`);
      return this.createDefaultAnalysis(query);
    }
  }

  /**
   * Perform LLM-based analysis
   */
  private async performLLMAnalysis(query: string): Promise<QueryAnalysis> {
    // Fix: generateJson expects a single string prompt, not a messages array.
    // Merge the system instruction and user content into one string.
    const prompt = `You are a query analysis agent for a customs/compliance knowledge base. Return only valid JSON, no markdown or explanation.

Analyze this query for a customs/compliance RAG system:

QUERY: "${ query }"

Determine:
1. Intent: classification, compliance, penalty, documentation, general, or multi-hop
2. Complexity: simple, moderate, complex, or multi-hop
3. Entities: extracted entities (products, regulations, countries, etc)
4. Multi-hop: does it require multiple retrieval steps?

Return JSON with schema: {
  "intent": "string",
  "complexity": "string",
  "entities": ["string"],
  "isMultiHop": boolean,
  "estimatedSubQueries": number,
  "confidence": number (0-100)
}`;

    try {
      const response = await providerService.generateJson(
        config.optimizationLlm.queryModel,
        prompt,
        config.optimizationLlm.timeoutMs
      );

      const parsed = this.parseAnalysisResponse(response);
      return {
        originalQuery: query,
        intent: parsed.intent,
        complexity: parsed.complexity,
        entities: parsed.entities || [],
        requiresExpansion: parsed.complexity === "complex" || parsed.complexity === "multi-hop",
        isMultiHop: parsed.isMultiHop || false,
        estimatedSubQueries: parsed.estimatedSubQueries || 1,
        confidence: Math.min(100, Math.max(0, parsed.confidence || 75)),
      };
    } catch (error) {
      logger.error(`LLM analysis failed: ${ error instanceof Error ? error.message : String(error) }`);
      return this.createDefaultAnalysis(query);
    }
  }

  /**
   * Parse LLM analysis response
   */
  private parseAnalysisResponse(response: string): any {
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
   * Create default analysis (heuristic fallback)
   */
  private createDefaultAnalysis(query: string): QueryAnalysis {
    const lowerQuery = query.toLowerCase();

    // Simple heuristic intent detection
    let intent: QueryAnalysis["intent"] = "general";
    if (/classif|catego|hs|code/.test(lowerQuery)) intent = "classification";
    else if (/compli|regul|requirement/.test(lowerQuery)) intent = "compliance";
    else if (/penalt|fine|tariff|duty/.test(lowerQuery)) intent = "penalty";
    else if (/doc|form|certif|process/.test(lowerQuery)) intent = "documentation";

    // Simple complexity detection
    let complexity: QueryAnalysis["complexity"] = "simple";
    const questionCount = (query.match(/\?/g) || []).length;
    const clauseCount = (query.match(/and|or|but|which|that/gi) || []).length;

    if (questionCount > 2 || clauseCount > 3) complexity = "complex";
    else if (clauseCount > 1 || query.length > 150) complexity = "moderate";

    // Extract entities (simple heuristic)
    const entities = this.extractEntitiesHeuristic(query);

    return {
      originalQuery: query,
      intent,
      complexity,
      entities,
      requiresExpansion: complexity !== "simple",
      isMultiHop: questionCount > 1 || complexity === "complex",
      estimatedSubQueries: Math.max(1, questionCount),
      confidence: 60,
    };
  }

  /**
   * Extract entities using simple heuristics
   */
  private extractEntitiesHeuristic(query: string): string[] {
    const entities: string[] = [];

    // Look for common patterns
    const productMatch = query.match(/(?:for|of|about)\s+([A-Z][a-z\s]+?)(?:\?|and|or|,|$)/);
    if (productMatch) entities.push(productMatch[1].trim());

    const countryMatch = query.match(/(?:in|from|to)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/);
    if (countryMatch) entities.push(countryMatch[1].trim());

    const hsCodeMatch = query.match(/HS\s*(\d{2,10})/i);
    if (hsCodeMatch) entities.push(`HS ${ hsCodeMatch[1] }`);

    return Array.from(new Set(entities));
  }

  /**
   * Generate retrieval strategy recommendation
   */
  async generateQueryPlan(analysis: QueryAnalysis): Promise<QueryPlan> {
    const strategy = this.recommendStrategy(analysis);

    return {
      originalQuery: analysis.originalQuery,
      analyzedIntent: analysis.intent,
      complexity: analysis.complexity,
      entities: analysis.entities,
      retrievalStrategy: strategy,
      shouldUseHyDE: analysis.complexity !== "simple",
      shouldExpandContext: analysis.complexity === "complex" || analysis.isMultiHop,
      shouldRetryOnLowConfidence: analysis.complexity !== "simple",
    };
  }

  /**
   * Recommend retrieval strategy
   */
  private recommendStrategy(analysis: QueryAnalysis): "standard" | "entity-focused" | "multi-hop" | "expansion" {
    if (analysis.isMultiHop || analysis.estimatedSubQueries > 1) return "multi-hop";
    if (analysis.entities.length > 2) return "entity-focused";
    if (analysis.complexity === "complex") return "expansion";
    return "standard";
  }
}

export const queryAgentService = new QueryAgentService();