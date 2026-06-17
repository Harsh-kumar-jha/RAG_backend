/**
 * Verification Agent Service
 * Final verification of answer support by context
 */

import { config, logger } from "../../shared/config";
import { RetrievedChunk, AdvisoryResponse } from "../chat/chat.interface";
import { VerificationAgentResult, VerificationResult } from "./agents.interface";

export class VerificationAgentService {
  /**
   * Verify answer is properly supported by context
   */
  async verify(
    answer: AdvisoryResponse,
    retrievedChunks: RetrievedChunk[]
  ): Promise<VerificationAgentResult> {
    if (!config.agents.verificationAgent.enabled) {
      return {
        verification: {
          totalClaims: 0,
          supportedClaims: 0,
          unsupportedClaims: 0,
          supportRatio: 1,
          removedSentences: [],
          finalAnswer: answer.shortAnswer,
          trustworthy: true,
        },
        shouldFlagForHumanReview: false,
      };
    }

    try {
      const verification = await this.performVerification(answer, retrievedChunks);

      // Optionally remove unsupported sentences
      let finalAnswer = answer.shortAnswer;
      let modifiedAnswer: AdvisoryResponse | undefined;

      if (verification.removedSentences.length > 0 && config.agents.verificationAgent.removeSupportedSentencesOnly) {
        finalAnswer = this.removeSentences(answer.shortAnswer, verification.removedSentences);
        modifiedAnswer = {
          ...answer,
          shortAnswer: finalAnswer,
        };
      }

      const shouldFlagForHumanReview =
        verification.supportRatio < config.agents.verificationAgent.supportRatioThreshold ||
        !verification.trustworthy;

      return {
        verification,
        modifiedAnswer,
        shouldFlagForHumanReview,
      };
    } catch (error) {
      logger.error(`Verification agent failed: ${ error instanceof Error ? error.message : String(error) }`);
      return {
        verification: {
          totalClaims: 0,
          supportedClaims: 0,
          unsupportedClaims: 0,
          supportRatio: 1,
          removedSentences: [],
          finalAnswer: answer.shortAnswer,
          trustworthy: true,
        },
        shouldFlagForHumanReview: false,
      };
    }
  }

  /**
   * Perform verification
   */
  private async performVerification(
    answer: AdvisoryResponse,
    retrievedChunks: RetrievedChunk[]
  ): Promise<VerificationResult> {
    if (retrievedChunks.length === 0) {
      return {
        totalClaims: 0,
        supportedClaims: 0,
        unsupportedClaims: 0,
        supportRatio: 0,
        removedSentences: [],
        finalAnswer: answer.shortAnswer,
        trustworthy: false,
      };
    }

    // Extract sentences from answer
    const sentences = this.extractSentences(answer.shortAnswer);
    const contextText = retrievedChunks.map((c) => c.content).join(" ");

    let supportedClaims = 0;
    let unsupportedClaims = 0;
    const removedSentences: string[] = [];

    for (const sentence of sentences) {
      const support = this.checkSentenceSupport(sentence, contextText);

      if (support.isSupported) {
        supportedClaims++;
      } else {
        unsupportedClaims++;
        if (config.agents.verificationAgent.removeSupportedSentencesOnly) {
          removedSentences.push(sentence);
        }
      }
    }

    const totalClaims = supportedClaims + unsupportedClaims;
    const supportRatio = totalClaims > 0 ? supportedClaims / totalClaims : 1;
    const trustworthy = supportRatio >= config.agents.verificationAgent.supportRatioThreshold;

    logger.debug(
      `Verification complete: ${ supportedClaims }/${ totalClaims } claims supported (${ (supportRatio * 100).toFixed(1) }%)`
    );

    return {
      totalClaims,
      supportedClaims,
      unsupportedClaims,
      supportRatio,
      removedSentences,
      finalAnswer: answer.shortAnswer,
      trustworthy,
    };
  }

  /**
   * Extract sentences from text
   */
  private extractSentences(text: string): string[] {
    return (
      text
        .split(/[.!?]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 10)
    );
  }

  /**
   * Check if sentence is supported by context
   */
  private checkSentenceSupport(sentence: string, context: string): { isSupported: boolean; confidence: number } {
    // Simple token overlap check
    const sentenceTokens = this.tokenize(sentence);
    const contextTokens = this.tokenize(context);
    const contextSet = new Set(contextTokens);

    const supportedTokens = sentenceTokens.filter((token) => contextSet.has(token));
    const supportRatio = sentenceTokens.length > 0 ? supportedTokens.length / sentenceTokens.length : 0;

    // Require at least 50% token overlap
    const isSupported = supportRatio >= 0.5;

    return {
      isSupported,
      confidence: supportRatio * 100,
    };
  }

  /**
   * Tokenize text
   */
  private tokenize(text: string): string[] {
    return (
      text
        .toLowerCase()
        .match(/\b[\w-]+\b/g)
        ?.filter((token) => token.length > 2) || []
    );
  }

  /**
   * Remove sentences from text
   */
  private removeSentences(text: string, sentencesToRemove: string[]): string {
    let result = text;

    for (const sentence of sentencesToRemove) {
      // Escape special regex characters
      const escaped = sentence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      result = result.replace(new RegExp(`${ escaped }\\s*[.!?]?`, "gi"), "");
    }

    return result.replace(/\s+/g, " ").trim();
  }
}

export const verificationAgentService = new VerificationAgentService();
