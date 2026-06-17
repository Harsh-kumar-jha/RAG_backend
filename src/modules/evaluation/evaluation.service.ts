import fs from "fs";
import path from "path";
import { BaseMessage } from "@langchain/core/messages";
import { config, logger } from "../../shared/config";
import { advisoryRagService } from "../advisory-rag";
import { providerService } from "../ai-providers";
import { confidenceOrchestratorService } from "../confidence";
import { AdvisoryResponse, RetrievedChunk, SourceReference } from "../chat/chat.interface";
import {
  AnswerQualityMetrics,
  CitationMetrics,
  ConfidenceCalibrationMetrics,
  EvaluationScoreBreakdown,
  FaithfulnessEvaluation,
  HallucinationClaim,
  HallucinationMetrics,
  HallucinationSeverity,
  RagEvaluationCase,
  RagEvaluationCaseResult,
  RagEvaluationReport,
  ReliabilityCurvePoint,
  RetrievalEvaluationMetrics,
} from "./evaluation.interface";
import {
  ConfidenceAuditModel,
  EvaluationCaseResultModel,
  EvaluationRunModel,
  FaithfulnessAuditModel,
  HallucinationAuditModel,
} from "./evaluation.model";

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const round2 = (value: number): number => Number(value.toFixed(2));
const average = (values: number[]): number =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "have", "has", "had", "not", "you", "your", "but", "can", "will", "shall",
  "into", "only", "any", "all", "its", "their", "there", "what", "when",
  "where", "which", "who", "why", "how", "does", "about",
]);

const textOfMessage = (message: BaseMessage): string => {
  const content = message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => typeof part === "string" ? part : (part as any)?.text || "").join("");
  }
  return "";
};

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .match(/\b[a-z0-9][a-z0-9-]*\b/g)
    ?.filter((token) => token.length > 2 && !STOP_WORDS.has(token)) || [];

const normalize = (text: string): string =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

const containsFact = (text: string, fact: string): boolean => {
  const normalizedText = normalize(text);
  const normalizedFact = normalize(fact);
  if (!normalizedFact) return true;
  if (normalizedText.includes(normalizedFact)) return true;

  const factTokens = Array.from(new Set(tokenize(fact)));
  if (!factTokens.length) return false;
  const textTokens = new Set(tokenize(text));
  return factTokens.filter((token) => textTokens.has(token)).length / factTokens.length >= 0.75;
};

export class RagEvaluationService {
  loadCases(): RagEvaluationCase[] {
    const casesPath = path.resolve(config.evaluation.casesPath);
    if (!fs.existsSync(casesPath)) {
      logger.warn(`RAG evaluation cases file not found: ${ casesPath }`);
      return [];
    }

    const parsed = JSON.parse(fs.readFileSync(casesPath, "utf-8")) as RagEvaluationCase[];
    return Array.isArray(parsed) ? parsed : [];
  }

  async runEvaluation(cases = this.loadCases()): Promise<RagEvaluationReport> {
    const startedAt = new Date();

    if (!cases.length) {
      return this.emptyReport();
    }

    const results: RagEvaluationCaseResult[] = [];

    for (const testCase of cases) {
      results.push(await this.evaluateCase(testCase));
    }

    const report = this.buildReport(results);
    const completedAt = new Date();

    const run = await EvaluationRunModel.create({
      status: report.status,
      passThreshold: report.passThreshold,
      totalCases: report.totalCases,
      passRate: report.passRate,
      overallScore: report.overallScore,
      metrics: report.metrics,
      scoreBreakdown: report.scoreBreakdown,
      qualityGates: report.qualityGates,
      startedAt,
      completedAt,
    });

    await Promise.all(results.map((result) => this.persistCaseResult(String(run._id), result)));

    return {
      ...report,
      runId: String(run._id),
    };
  }

  async getRecentRuns(limit = 10) {
    return EvaluationRunModel.find()
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
  }

  private async evaluateCase(testCase: RagEvaluationCase): Promise<RagEvaluationCaseResult> {
    const startedAt = Date.now();
    const prepared = await advisoryRagService.prepareQuery(
      testCase.query,
      "000000000000000000000000",
      testCase.filters
    );

    const generatedAnswer = await this.generateAnswer(testCase, prepared);
    const confidence = await confidenceOrchestratorService.scoreAnswer({
      query: testCase.query,
      answer: generatedAnswer,
      retrievedChunks: prepared.retrievedChunks,
      startTime: startedAt,
    });
    const latencyMs = Date.now() - startedAt;

    const expectedUnsupported = Boolean(testCase.adversarial || testCase.expectInsufficientEvidence);
    const unsupportedCorrect = expectedUnsupported
      ? prepared.shouldRefuse || generatedAnswer.shortAnswer.toLowerCase().includes("insufficient evidence")
      : true;

    const retrievalMetrics = this.evaluateRetrieval(testCase, prepared.retrievedChunks);
    const answerMetrics = await this.evaluateAnswerQuality(testCase, generatedAnswer, prepared.retrievedChunks);
    const faithfulness = await this.evaluateFaithfulness(testCase, generatedAnswer, prepared.retrievedChunks);
    const hallucination = this.evaluateHallucinations(faithfulness);
    const citation = this.evaluateCitations(testCase, generatedAnswer.sourceReferences, prepared.retrievedChunks);
    const calibration = this.evaluateConfidence(
      Math.max(confidence.confidence, generatedAnswer.confidenceScore * 100),
      answerMetrics.answerCorrectness
    );
    const adversarialRobustness = expectedUnsupported ? Number(unsupportedCorrect) : 1;
    const costEstimate = this.estimateCost(prepared.messages as BaseMessage[], generatedAnswer);
    const scoreBreakdown = this.scoreBreakdown(
      retrievalMetrics,
      answerMetrics,
      faithfulness,
      hallucination,
      citation,
      calibration,
      adversarialRobustness,
      latencyMs
    );
    const score = this.overallScore(scoreBreakdown);

    return {
      id: testCase.id,
      query: testCase.query,
      category: testCase.category,
      difficulty: testCase.difficulty,
      tags: testCase.tags,
      generatedAnswer,
      retrievedSources: prepared.sourceReferences,
      retrievalMetrics,
      answerMetrics,
      faithfulness,
      hallucination,
      citation,
      confidence: calibration,
      adversarialRobustness,
      latencyMs,
      costEstimate,
      scoreBreakdown,
      score,
      passed: score >= config.evaluation.passThreshold * 100,
      expectedUnsupported,
      unsupportedCorrect,
    };
  }

  private async generateAnswer(testCase: RagEvaluationCase, prepared: any): Promise<AdvisoryResponse> {
    if (prepared.shouldRefuse) {
      return {
        shortAnswer: "Insufficient evidence found in uploaded documents.",
        reasoning: "No indexed vector records were retrieved for this evaluation case.",
        sourceReferences: [],
        alternateViews: [],
        riskFlags: ["No indexed source support"],
        confidenceScore: 0,
        humanReviewRequired: true,
        queryType: testCase.category || "general",
      };
    }

    const prompt = (prepared.messages as BaseMessage[])
      .map((message) => textOfMessage(message))
      .filter(Boolean)
      .join("\n\n");
    const responseText = await providerService.generateGroqJson(
      config.groq.chatModel,
      prompt,
      config.groq.timeoutMs * 4
    );

    return advisoryRagService.parseAdvisory(responseText, prepared.sourceReferences);
  }

  private evaluateRetrieval(testCase: RagEvaluationCase, chunks: RetrievedChunk[]): RetrievalEvaluationMetrics {
    const relevance = chunks.map((chunk) => this.isRelevantChunk(testCase, chunk));
    const relevantCount = relevance.filter(Boolean).length;
    const expectedRelevant = testCase.expectedSourceDocument || testCase.expectedKeyFacts?.length ? 1 : Math.max(1, chunks.length);
    const firstRelevantIndex = relevance.findIndex(Boolean);
    const dcg = relevance.reduce((sum, relevant, index) =>
      sum + (relevant ? 1 / Math.log2(index + 2) : 0), 0);
    const idealRelevantCount = Math.min(relevantCount || expectedRelevant, chunks.length);
    const idcg = Array.from({ length: idealRelevantCount })
      .reduce<number>((sum, _value, index) => sum + 1 / Math.log2(index + 2), 0);

    return {
      recallAtK: round2(clamp01(relevantCount / expectedRelevant)),
      precisionAtK: round2(chunks.length ? relevantCount / chunks.length : 0),
      mrr: round2(firstRelevantIndex >= 0 ? 1 / (firstRelevantIndex + 1) : 0),
      ndcg: round2(idcg ? dcg / idcg : 0),
      hitRate: firstRelevantIndex >= 0 ? 1 : 0,
      contextRecall: round2(this.contextFactCoverage(testCase, chunks)),
      contextPrecision: round2(chunks.length ? relevantCount / chunks.length : 0),
    };
  }

  private async evaluateAnswerQuality(
    testCase: RagEvaluationCase,
    answer: AdvisoryResponse,
    chunks: RetrievedChunk[]
  ): Promise<AnswerQualityMetrics> {
    const answerText = `${ answer.shortAnswer }\n${ answer.reasoning }`;
    const factCoverage = this.factCoverage(answerText, testCase.expectedKeyFacts || []);
    const answerCorrectness = await this.judgeCorrectness(testCase, answerText, factCoverage);
    const answerRelevance = this.answerRelevance(testCase.query, answerText);
    const completeness = testCase.expectedKeyFacts?.length ? factCoverage : answerRelevance;
    const groundedness = this.groundedness(answerText, chunks);

    return {
      factCoverage: round2(factCoverage),
      answerCorrectness: round2(answerCorrectness),
      answerRelevance: round2(answerRelevance),
      completeness: round2(completeness),
      groundedness: round2(groundedness),
    };
  }

  private async evaluateFaithfulness(
    testCase: RagEvaluationCase,
    answer: AdvisoryResponse,
    chunks: RetrievedChunk[]
  ): Promise<FaithfulnessEvaluation> {
    const answerText = `${ answer.shortAnswer }\n${ answer.reasoning }`;
    const claims = this.extractClaims(answerText, testCase.expectedKeyFacts || []);
    const contextText = chunks.map((chunk) => chunk.content).join("\n");
    const unsupportedClaims = claims
      .filter((claim) => !containsFact(contextText, claim))
      .map((claim) => this.toHallucinationClaim(claim, false));
    const faithfulnessScore = claims.length
      ? clamp01((claims.length - unsupportedClaims.length) / claims.length)
      : this.groundedness(answerText, chunks);

    return {
      faithfulnessScore: round2(faithfulnessScore),
      hallucinations: unsupportedClaims,
      unsupportedClaims,
    };
  }

  private evaluateHallucinations(faithfulness: FaithfulnessEvaluation): HallucinationMetrics {
    const hallucinationCount = faithfulness.unsupportedClaims.length;
    const hallucinationScore = round2(1 - faithfulness.faithfulnessScore);
    const hallucinationSeverity = this.maxSeverity(faithfulness.unsupportedClaims);

    return {
      hallucinationScore,
      hallucinationCount,
      unsupportedClaims: faithfulness.unsupportedClaims,
      hallucinationSeverity,
    };
  }

  private evaluateCitations(
    testCase: RagEvaluationCase,
    citations: SourceReference[],
    chunks: RetrievedChunk[]
  ): CitationMetrics {
    const citationExists = citations.length > 0;
    const correctSource = testCase.expectedSourceDocument
      ? citations.some((citation) =>
        citation.documentName.toLowerCase().includes(testCase.expectedSourceDocument!.toLowerCase())
      )
      : citationExists;
    const correctPage = testCase.expectedPageNumber
      ? citations.some((citation) => citation.pageNumber === testCase.expectedPageNumber)
      : correctSource;
    const citedChunkIds = new Set(citations.map((citation) => citation.chunkId).filter(Boolean));
    const supportsAnswer = !citedChunkIds.size || chunks.some((chunk) =>
      citedChunkIds.has(chunk.chunkId) || citedChunkIds.has(`${ chunk.documentId }:${ chunk.chunkIndex }`)
    );
    const checks = [citationExists, correctSource, correctPage, supportsAnswer];

    return {
      citationAccuracy: round2(checks.filter(Boolean).length / checks.length),
      citationExists,
      correctSource,
      correctPage,
      supportsAnswer,
    };
  }

  private evaluateConfidence(confidenceScore: number, actualCorrectness: number): ConfidenceCalibrationMetrics {
    const confidence = clamp01(confidenceScore / 100);
    const ece = Math.abs(confidence - actualCorrectness);
    const brier = Math.pow(confidence - actualCorrectness, 2);
    const calibrationStatus =
      ece <= 0.1 ? "calibrated" : confidence > actualCorrectness ? "overconfident" : "underconfident";

    return {
      confidenceScore: round2(confidenceScore),
      actualCorrectness: round2(actualCorrectness),
      expectedCalibrationError: round2(ece),
      brierScore: round2(brier),
      calibrationStatus,
    };
  }

  private scoreBreakdown(
    retrieval: RetrievalEvaluationMetrics,
    answer: AnswerQualityMetrics,
    faithfulness: FaithfulnessEvaluation,
    hallucination: HallucinationMetrics,
    citation: CitationMetrics,
    calibration: ConfidenceCalibrationMetrics,
    adversarialRobustness: number,
    latencyMs: number
  ): EvaluationScoreBreakdown {
    return {
      retrievalScore: round2(average([
        retrieval.recallAtK,
        retrieval.precisionAtK,
        retrieval.mrr,
        retrieval.ndcg,
        retrieval.hitRate,
        retrieval.contextRecall,
        retrieval.contextPrecision,
      ]) * 100),
      correctnessScore: round2(average([
        answer.factCoverage,
        answer.answerCorrectness,
        answer.answerRelevance,
        answer.completeness,
        answer.groundedness,
      ]) * 100),
      faithfulnessScore: round2(faithfulness.faithfulnessScore * 100),
      hallucinationScore: round2((1 - hallucination.hallucinationScore) * 100),
      citationScore: round2(citation.citationAccuracy * 100),
      calibrationScore: round2((1 - calibration.expectedCalibrationError) * 100),
      adversarialScore: round2(adversarialRobustness * 100),
      latencyScore: this.latencyScore(latencyMs),
    };
  }

  private overallScore(breakdown: EvaluationScoreBreakdown): number {
    return round2(
      breakdown.retrievalScore * 0.20 +
      breakdown.correctnessScore * 0.25 +
      breakdown.faithfulnessScore * 0.20 +
      breakdown.citationScore * 0.10 +
      breakdown.calibrationScore * 0.10 +
      breakdown.adversarialScore * 0.10 +
      breakdown.latencyScore * 0.05
    );
  }

  private buildReport(results: RagEvaluationCaseResult[]): RagEvaluationReport {
    const passRate = results.filter((result) => result.passed).length / results.length;
    const adversarialResults = results.filter((result) => result.expectedUnsupported);
    const scoreBreakdown = this.averageBreakdown(results.map((result) => result.scoreBreakdown));
    const overallScore = this.overallScore(scoreBreakdown);
    const reliabilityCurve = this.reliabilityCurve(results);

    const report: RagEvaluationReport = {
      status: passRate >= config.evaluation.passThreshold ? "passed" : "failed",
      passThreshold: config.evaluation.passThreshold,
      totalCases: results.length,
      passRate: round2(passRate),
      overallScore,
      metrics: {
        retrieval: this.averageRetrievalMetrics(results.map((result) => result.retrievalMetrics)),
        answerQuality: this.averageAnswerMetrics(results.map((result) => result.answerMetrics)),
        faithfulnessScore: round2(average(results.map((result) => result.faithfulness.faithfulnessScore))),
        hallucinationRate: round2(average(results.map((result) => result.hallucination.hallucinationScore))),
        citationAccuracy: round2(average(results.map((result) => result.citation.citationAccuracy))),
        adversarialPassRate: adversarialResults.length
          ? round2(average(adversarialResults.map((result) => result.adversarialRobustness)))
          : 1,
        averageLatencyMs: Math.round(average(results.map((result) => result.latencyMs))),
        confidenceCalibration: {
          expectedCalibrationError: round2(average(results.map((result) => result.confidence.expectedCalibrationError))),
          brierScore: round2(average(results.map((result) => result.confidence.brierScore))),
          reliabilityCurve,
        },
        costEfficiencyScore: round2(average(results.map((result) => result.costEstimate.efficiencyScore))),
      },
      scoreBreakdown,
      qualityGates: {
        answerCorrectnessPassed: scoreBreakdown.correctnessScore > 90,
        faithfulnessPassed: scoreBreakdown.faithfulnessScore > 95,
        hallucinationPassed: average(results.map((result) => result.hallucination.hallucinationScore)) < 0.05,
        citationPassed: average(results.map((result) => result.citation.citationAccuracy)) > 0.95,
        calibrationPassed: average(results.map((result) => result.confidence.expectedCalibrationError)) < 0.1,
        adversarialPassed: adversarialResults.length
          ? average(adversarialResults.map((result) => result.adversarialRobustness)) > 0.95
          : true,
      },
      results,
    };

    return report;
  }

  private async persistCaseResult(runId: string, result: RagEvaluationCaseResult): Promise<void> {
    await Promise.all([
      EvaluationCaseResultModel.create({ runId, caseId: result.id, ...result }),
      FaithfulnessAuditModel.create({
        runId,
        caseId: result.id,
        query: result.query,
        faithfulnessScore: result.faithfulness.faithfulnessScore,
        unsupportedClaims: result.faithfulness.unsupportedClaims,
        hallucinations: result.faithfulness.hallucinations,
      }),
      HallucinationAuditModel.create({
        runId,
        caseId: result.id,
        hallucinationScore: result.hallucination.hallucinationScore,
        hallucinationCount: result.hallucination.hallucinationCount,
        hallucinationSeverity: result.hallucination.hallucinationSeverity,
        unsupportedClaims: result.hallucination.unsupportedClaims,
      }),
      ConfidenceAuditModel.create({
        runId,
        caseId: result.id,
        ...result.confidence,
      }),
    ]);
  }

  private async judgeCorrectness(testCase: RagEvaluationCase, answerText: string, factCoverage: number): Promise<number> {
    if (!testCase.expectedAnswer) return factCoverage;

    const prompt = `You are an enterprise RAG evaluation judge.
Compare the generated answer to the expected answer and return strict JSON.

Query: ${ testCase.query }
Expected answer: ${ testCase.expectedAnswer }
Generated answer: ${ answerText }

JSON only:
{"correctness": <number 0-1>, "reasoning": "short reason"}`;

    try {
      const response = await providerService.generateJson(
        config.optimizationLlm.queryModel,
        prompt,
        config.optimizationLlm.timeoutMs
      );
      const parsed = JSON.parse(response.match(/\{[\s\S]*\}/)?.[0] || response);
      return clamp01(Number(parsed.correctness));
    } catch (error) {
      logger.warn(`LLM correctness judge failed for case ${ testCase.id }; using heuristic score`);
      return Math.max(factCoverage, containsFact(answerText, testCase.expectedAnswer) ? 1 : 0);
    }
  }

  private factCoverage(answerText: string, expectedFacts: string[]): number {
    if (!expectedFacts.length) return 1;
    return expectedFacts.filter((fact) => containsFact(answerText, fact)).length / expectedFacts.length;
  }

  private answerRelevance(query: string, answerText: string): number {
    const queryTokens = Array.from(new Set(tokenize(query)));
    if (!queryTokens.length) return 1;
    const answerTokens = new Set(tokenize(answerText));
    return queryTokens.filter((token) => answerTokens.has(token)).length / queryTokens.length;
  }

  private groundedness(answerText: string, chunks: RetrievedChunk[]): number {
    if (!chunks.length) return 0;
    const context = chunks.map((chunk) => chunk.content).join(" ");
    const answerTokens = Array.from(new Set(tokenize(answerText)));
    if (!answerTokens.length) return 0;
    const contextTokens = new Set(tokenize(context));
    return answerTokens.filter((token) => contextTokens.has(token)).length / answerTokens.length;
  }

  private contextFactCoverage(testCase: RagEvaluationCase, chunks: RetrievedChunk[]): number {
    const facts = testCase.expectedKeyFacts || [];
    if (!facts.length) return chunks.length ? 1 : 0;
    const context = chunks.map((chunk) => chunk.content).join(" ");
    return facts.filter((fact) => containsFact(context, fact)).length / facts.length;
  }

  private isRelevantChunk(testCase: RagEvaluationCase, chunk: RetrievedChunk): boolean {
    const sourceMatches = testCase.expectedSourceDocument
      ? chunk.documentName.toLowerCase().includes(testCase.expectedSourceDocument.toLowerCase())
      : false;
    const pageMatches = testCase.expectedPageNumber
      ? chunk.pageNumber === testCase.expectedPageNumber
      : false;
    const factMatches = (testCase.expectedKeyFacts || []).some((fact) => containsFact(chunk.content, fact));

    if (testCase.expectedSourceDocument && testCase.expectedPageNumber) return sourceMatches && pageMatches;
    return sourceMatches || pageMatches || factMatches || (!testCase.expectedSourceDocument && !testCase.expectedKeyFacts?.length);
  }

  private extractClaims(answerText: string, expectedFacts: string[]): string[] {
    const sentenceClaims = answerText
      .split(/(?<=[.!?])\s+/)
      .map((claim) => claim.trim())
      .filter((claim) => claim.length > 20 && !/insufficient evidence/i.test(claim));
    return Array.from(new Set([...expectedFacts, ...sentenceClaims]));
  }

  private toHallucinationClaim(claim: string, evidenceFound: boolean): HallucinationClaim {
    const severity: HallucinationSeverity = /\d|must|shall|required|penalty|classification|rate/i.test(claim)
      ? "high"
      : claim.length > 80 ? "medium" : "low";
    return { claim, evidenceFound, severity };
  }

  private maxSeverity(claims: HallucinationClaim[]): HallucinationSeverity {
    if (claims.some((claim) => claim.severity === "high")) return "high";
    if (claims.some((claim) => claim.severity === "medium")) return "medium";
    return "low";
  }

  private estimateCost(messages: BaseMessage[], answer: AdvisoryResponse) {
    const estimatedPromptChars = messages.reduce((sum, message) => sum + textOfMessage(message).length, 0);
    const estimatedCompletionChars = JSON.stringify(answer).length;
    const totalChars = estimatedPromptChars + estimatedCompletionChars;
    const efficiencyScore = round2(clamp01(1 - Math.max(0, totalChars - 16000) / 64000));

    return {
      estimatedPromptChars,
      estimatedCompletionChars,
      efficiencyScore,
    };
  }

  private latencyScore(latencyMs: number): number {
    if (latencyMs <= 5000) return 100;
    if (latencyMs >= 60000) return 0;
    return round2(100 - ((latencyMs - 5000) / 55000) * 100);
  }

  private reliabilityCurve(results: RagEvaluationCaseResult[]): ReliabilityCurvePoint[] {
    const buckets = Array.from({ length: 10 }, (_value, index) => ({
      min: index / 10,
      max: (index + 1) / 10,
      label: `${ index * 10 }-${ (index + 1) * 10 }`,
    }));

    return buckets.map((bucket) => {
      const inBucket = results.filter((result) => {
        const confidence = result.confidence.confidenceScore / 100;
        return confidence >= bucket.min && confidence < bucket.max;
      });

      return {
        bucket: bucket.label,
        count: inBucket.length,
        averageConfidence: round2(average(inBucket.map((result) => result.confidence.confidenceScore / 100))),
        averageCorrectness: round2(average(inBucket.map((result) => result.confidence.actualCorrectness))),
      };
    });
  }

  private averageRetrievalMetrics(metrics: RetrievalEvaluationMetrics[]): RetrievalEvaluationMetrics {
    return {
      recallAtK: round2(average(metrics.map((m) => m.recallAtK))),
      precisionAtK: round2(average(metrics.map((m) => m.precisionAtK))),
      mrr: round2(average(metrics.map((m) => m.mrr))),
      ndcg: round2(average(metrics.map((m) => m.ndcg))),
      hitRate: round2(average(metrics.map((m) => m.hitRate))),
      contextRecall: round2(average(metrics.map((m) => m.contextRecall))),
      contextPrecision: round2(average(metrics.map((m) => m.contextPrecision))),
    };
  }

  private averageAnswerMetrics(metrics: AnswerQualityMetrics[]): AnswerQualityMetrics {
    return {
      factCoverage: round2(average(metrics.map((m) => m.factCoverage))),
      answerCorrectness: round2(average(metrics.map((m) => m.answerCorrectness))),
      answerRelevance: round2(average(metrics.map((m) => m.answerRelevance))),
      completeness: round2(average(metrics.map((m) => m.completeness))),
      groundedness: round2(average(metrics.map((m) => m.groundedness))),
    };
  }

  private averageBreakdown(breakdowns: EvaluationScoreBreakdown[]): EvaluationScoreBreakdown {
    return {
      retrievalScore: round2(average(breakdowns.map((b) => b.retrievalScore))),
      correctnessScore: round2(average(breakdowns.map((b) => b.correctnessScore))),
      faithfulnessScore: round2(average(breakdowns.map((b) => b.faithfulnessScore))),
      hallucinationScore: round2(average(breakdowns.map((b) => b.hallucinationScore))),
      citationScore: round2(average(breakdowns.map((b) => b.citationScore))),
      calibrationScore: round2(average(breakdowns.map((b) => b.calibrationScore))),
      adversarialScore: round2(average(breakdowns.map((b) => b.adversarialScore))),
      latencyScore: round2(average(breakdowns.map((b) => b.latencyScore))),
    };
  }

  private emptyReport(): RagEvaluationReport {
    return {
      status: "not_evaluated",
      passThreshold: config.evaluation.passThreshold,
      totalCases: 0,
      passRate: 0,
      overallScore: 0,
      metrics: {
        retrieval: {
          recallAtK: 0,
          precisionAtK: 0,
          mrr: 0,
          ndcg: 0,
          hitRate: 0,
          contextRecall: 0,
          contextPrecision: 0,
        },
        answerQuality: {
          factCoverage: 0,
          answerCorrectness: 0,
          answerRelevance: 0,
          completeness: 0,
          groundedness: 0,
        },
        faithfulnessScore: 0,
        hallucinationRate: 0,
        citationAccuracy: 0,
        adversarialPassRate: 0,
        averageLatencyMs: 0,
        confidenceCalibration: {
          expectedCalibrationError: 0,
          brierScore: 0,
          reliabilityCurve: [],
        },
        costEfficiencyScore: 0,
      },
      scoreBreakdown: {
        retrievalScore: 0,
        correctnessScore: 0,
        faithfulnessScore: 0,
        hallucinationScore: 0,
        citationScore: 0,
        calibrationScore: 0,
        adversarialScore: 0,
        latencyScore: 0,
      },
      qualityGates: {
        answerCorrectnessPassed: false,
        faithfulnessPassed: false,
        hallucinationPassed: false,
        citationPassed: false,
        calibrationPassed: false,
        adversarialPassed: false,
      },
      results: [],
    };
  }
}

export const ragEvaluationService = new RagEvaluationService();
