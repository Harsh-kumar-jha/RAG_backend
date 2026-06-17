/**
 * Groundedness Validation Service
 * Detects hallucinations and validates answer grounding in context
 */

import { logger, config } from "../../shared/config";
import { providerService } from "../ai-providers";
import {
  GroundednessValidationInput,
  GroundednessValidationResult,
  HallucinationDetection,
  SupportedClaim,
} from "./confidence.interface";

export class GroundednessValidatorService {
  /**
   * Validate whether answer is grounded in retrieved context
   */
  async validateGroundedness(
    input: GroundednessValidationInput
  ): Promise<GroundednessValidationResult> {
    const { query, answer, chunks } = input;

    if (!chunks || chunks.length === 0) {
      logger.warn("No chunks provided for groundedness validation");
      return {
        score: 0,
        isGrounded: false,
        hallucinations: [],
        supportedClaims: [],
        reasoning: "No retrieved context available for grounding validation.",
      };
    }

    try {
      const result = await this.evaluateWithGroq(query, answer, chunks);
      return result;
    } catch (error) {
      logger.error("Error in groundedness validation:", error);
      // Fallback to heuristic evaluation
      return this.heuristicGroundednessCheck(answer, chunks);
    }
  }

  /**
   * Use Groq to validate groundedness
   * Leverages LLM reasoning for accurate hallucination detection
   */
  private async evaluateWithGroq(
    query: string,
    answer: string,
    chunks: Array<{ content: string; metadata: { documentId: string; chunkId: string } }>
  ): Promise<GroundednessValidationResult> {
    const model = config.confidence.groundednessValidator.model;
    const contextText = chunks
      .map((c) => `[Source: ${ c.metadata.chunkId }]\n${ c.content }`)
      .join("\n\n---\n\n");

    const validationPrompt = this.buildGroundednessPrompt(
      query,
      answer,
      contextText
    );

    try {
      const responseText = await providerService.generateJson(
        model,
        validationPrompt,
        config.confidence.groundednessValidator.timeout
      );

      let result: any;
      try {
        result = JSON.parse(responseText);
      } catch {
        // Try to extract JSON from response
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        result = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      }

      return {
        score: Math.min(100, Math.max(0, result.groundedness_score || 50)),
        isGrounded: (result.groundedness_score || 50) >= config.confidence.thresholds.groundedness.minScore * 100,
        hallucinations: (result.hallucinations || []).map((h: any) => ({
          claim: h.claim || "",
          confidence: Math.min(100, Math.max(0, h.confidence || 50)),
          reason: h.reason || "Not grounded in context",
        })),
        supportedClaims: (result.supported_claims || []).map((c: any) => ({
          claim: c.claim || "",
          supportingChunks: c.supporting_chunks || [],
          confidence: Math.min(100, Math.max(0, c.confidence || 80)),
        })),
        reasoning: result.reasoning || "Groundedness evaluation completed",
      };
    } catch (error) {
      logger.error("Groq groundedness validation failed:", error);
      throw error;
    }
  }

  /**
   * Build groundedness validation prompt for Groq
   */
  private buildGroundednessPrompt(
    query: string,
    answer: string,
    context: string
  ): string {
    return `You are a groundedness validation expert. Analyze whether the answer is supported by the provided context.

TASK:
1. Extract key claims from the answer
2. Check if each claim is supported by the context
3. Identify any clear hallucinations (factual claims NOT in context)
4. Rate overall groundedness 0-100

SCORING GUIDELINES:
- 90-100: All main facts are supported, minor inferences acceptable
- 75-89: Most facts supported, some minor unsupported details
- 60-74: Core answer is supported but multiple details unsupported
- 40-59: Significant unsupported claims mixed with supported facts
- Below 40: Mostly hallucinated content not grounded in context

RULES:
- Logical inferences from facts = acceptable (NOT hallucination)
- Rephrasing of context = acceptable (NOT hallucination)
- Direct contradictions of context = hallucination
- Missing context details = NOT hallucination (answer is still grounded)
- Be lenient on style/wording differences

QUERY: ${ query }

ANSWER TO VALIDATE:
${ answer }

RETRIEVED CONTEXT:
${ context }

RESPOND WITH ONLY VALID JSON (no markdown, no code blocks):
{
  "groundedness_score": <number 0-100>,
  "hallucinations": [
    {
      "claim": "string",
      "confidence": <number 0-100 likelihood of hallucination>,
      "reason": "string"
    }
  ],
  "supported_claims": [
    {
      "claim": "string",
      "supporting_chunks": ["chunk_id"],
      "confidence": <number 0-100>
    }
  ],
  "reasoning": "string explanation of score"
}`;
  }

  /**
   * Heuristic groundedness check (fast fallback)
   * Checks overlap between answer and context
   */
  private heuristicGroundednessCheck(
    answer: string,
    chunks: Array<{ content: string; metadata: { documentId: string; chunkId: string } }>
  ): GroundednessValidationResult {
    const contextText = chunks.map((c) => c.content).join(" ");
    const contextTokens = new Set(this.tokenize(contextText.toLowerCase()));
    const answerTokens = this.tokenize(answer.toLowerCase());

    // Calculate overlap
    const overlapCount = answerTokens.filter((token) =>
      contextTokens.has(token)
    ).length;

    const overlapRatio = answerTokens.length > 0 ? overlapCount / answerTokens.length : 0;
    const groundednessScore = Math.min(100, overlapRatio * 100);

    // Simple hallucination detection: sentences without significant overlap
    const answerSentences = answer.match(/[^.!?]+[.!?]+/g) || [];
    const hallucinations: HallucinationDetection[] = [];

    for (const sentence of answerSentences) {
      const sentenceTokens = this.tokenize(sentence.toLowerCase());
      const sentenceOverlap = sentenceTokens.filter((t) =>
        contextTokens.has(t)
      ).length;
      const sentenceRatio =
        sentenceTokens.length > 0 ? sentenceOverlap / sentenceTokens.length : 0;

      if (sentenceRatio < 0.3 && sentenceTokens.length > 5) {
        hallucinations.push({
          claim: sentence.trim(),
          confidence: Math.min(100, (1 - sentenceRatio) * 100),
          reason: "Low overlap with retrieved context",
        });
      }
    }

    return {
      score: groundednessScore,
      isGrounded: groundednessScore >= 70,
      hallucinations,
      supportedClaims: [],
      reasoning: `Heuristic evaluation: ${ overlapRatio.toFixed(2) } token overlap with context`,
    };
  }

  /**
   * Tokenize text for overlap analysis
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .match(/\b\w+\b/g)
      ?.filter((t) => t.length > 2) || [];
  }

  /**
   * Get groundedness explanation
   */
  getGroundednessExplanation(result: GroundednessValidationResult): string {
    if (result.score >= 85) {
      return "Answer is well-grounded in the provided context with strong supporting evidence.";
    } else if (result.score >= 70) {
      return "Answer is mostly grounded with minor details not explicitly in context.";
    } else if (result.score >= 50) {
      return "Answer has partial grounding with some unsupported claims.";
    } else {
      return `Answer has significant grounding issues with ${ result.hallucinations.length } potential hallucinations.`;
    }
  }
}

export const groundednessValidatorService = new GroundednessValidatorService();
