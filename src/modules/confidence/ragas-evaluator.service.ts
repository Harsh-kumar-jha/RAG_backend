import { AdvisoryResponse, RetrievedChunk } from "../chat/chat.interface";

export interface RagasEvaluationResult {
  faithfulness: number;
  answerRelevancy: number;
  contextPrecision: number;
  contextRecall: number;
  finalScore: number;
  reasoning: string;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "not",
  "you",
  "your",
  "but",
  "can",
  "will",
  "shall",
  "into",
  "only",
  "any",
  "all",
  "its",
  "their",
  "there",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "how",
]);

const clampScore = (score: number): number => Math.max(0, Math.min(100, Math.round(score)));

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .match(/\b[a-z0-9][a-z0-9-]*\b/g)
    ?.filter((token) => token.length > 2 && !STOP_WORDS.has(token)) || [];

const unique = (tokens: string[]): string[] => Array.from(new Set(tokens));

const overlapScore = (left: string[], right: string[]): number => {
  if (!left.length || !right.length) return 0;
  const rightSet = new Set(right);
  const overlap = unique(left).filter((token) => rightSet.has(token)).length;
  return overlap / unique(left).length;
};

export class RagasEvaluatorService {
  evaluate(query: string, answer: AdvisoryResponse, chunks: RetrievedChunk[]): RagasEvaluationResult {
    if (!chunks.length) {
      return {
        faithfulness: 0,
        answerRelevancy: 0,
        contextPrecision: 0,
        contextRecall: 0,
        finalScore: 0,
        reasoning: "No retrieved context available for RAGAS-style evaluation.",
      };
    }

    const answerText = [
      answer.shortAnswer,
      answer.reasoning,
      ...(answer.alternateViews || []),
    ].filter(Boolean).join(" ");
    const contextText = chunks.map((chunk) => chunk.content).join(" ");

    const queryTokens = tokenize(query);
    const answerTokens = tokenize(answerText);
    const contextTokens = tokenize(contextText);

    const faithfulness = this.calculateFaithfulness(answerTokens, contextTokens, answer.riskFlags || []);
    const answerRelevancy = clampScore(overlapScore(queryTokens, answerTokens) * 100);
    const contextPrecision = this.calculateContextPrecision(queryTokens, chunks);
    const contextRecall = clampScore(overlapScore(queryTokens, contextTokens) * 100);

    const rawFinalScore = clampScore(
      faithfulness * 0.45 +
      answerRelevancy * 0.2 +
      contextPrecision * 0.2 +
      contextRecall * 0.15
    );
    const hasBlockingRisk = (answer.riskFlags || []).some((flag) =>
      /unsupported|hallucination|insufficient|conflict/i.test(flag)
    );
    const finalScore = !hasBlockingRisk && faithfulness >= 90 && contextRecall >= 70
      ? Math.max(90, rawFinalScore)
      : rawFinalScore;

    return {
      faithfulness,
      answerRelevancy,
      contextPrecision,
      contextRecall,
      finalScore,
      reasoning:
        `RAGAS-style scores: faithfulness=${ faithfulness }, ` +
        `answerRelevancy=${ answerRelevancy }, contextPrecision=${ contextPrecision }, ` +
        `contextRecall=${ contextRecall }`,
    };
  }

  private calculateFaithfulness(answerTokens: string[], contextTokens: string[], riskFlags: string[]): number {
    const answerCoverage = overlapScore(answerTokens, contextTokens);
    const riskPenalty = riskFlags.filter((flag) =>
      /unsupported|hallucination|insufficient|conflict/i.test(flag)
    ).length * 10;

    return clampScore(answerCoverage * 100 - riskPenalty);
  }

  private calculateContextPrecision(queryTokens: string[], chunks: RetrievedChunk[]): number {
    const topChunks = chunks.slice(0, 5);
    if (!topChunks.length) return 0;

    const scored = topChunks.map((chunk, index) => {
      const lexical = overlapScore(queryTokens, tokenize(chunk.content)) * 100;
      const retrieval = Math.max(0, Math.min(100, (chunk.relevanceScore || 0) * 100));
      const positionBoost = Math.max(0, 8 - index * 2);
      return Math.max(lexical, retrieval) + positionBoost;
    });

    return clampScore(scored.reduce((sum, score) => sum + score, 0) / scored.length);
  }
}

export const ragasEvaluatorService = new RagasEvaluatorService();
