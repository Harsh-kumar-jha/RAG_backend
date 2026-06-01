import fs from "fs";
import path from "path";
import { config, logger } from "../../shared/config";
import { ConfidenceAnalyticsModel } from "../chat/confidence-analytics.model";
import { advisoryRagService } from "../advisory-rag";
import { RagEvaluationCase, RagEvaluationReport } from "./evaluation.interface";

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
    if (!cases.length) {
      return {
        status: "not_evaluated",
        passThreshold: config.evaluation.passThreshold,
        totalCases: 0,
        passRate: 0,
        metrics: {
          sourceHitRate: 0,
          citationHitRate: 0,
          recallAtK: 0,
          precisionProxy: 0,
          adversarialPassRate: 0,
          averageLatencyMs: 0,
          unsupportedAnswerRate: 0,
          hallucinationTrackingRate: 0,
          humanReviewCorrectness: null,
        },
        results: [],
      };
    }

    const results = [];

    for (const testCase of cases) {
      const startedAt = Date.now();
      const prepared = await advisoryRagService.prepareQuery(
        testCase.query,
        "000000000000000000000000",
        testCase.filters
      );
      const latencyMs = Date.now() - startedAt;

      const sourceHit = testCase.expectedSourceDocument
        ? prepared.sourceReferences.some((source) =>
          source.documentName.toLowerCase().includes(testCase.expectedSourceDocument!.toLowerCase())
        )
        : prepared.sourceReferences.length > 0;

      const citationHit = testCase.expectedPageNumber
        ? prepared.sourceReferences.some((source) => source.pageNumber === testCase.expectedPageNumber)
        : sourceHit;

      const expectedUnsupported = Boolean(testCase.adversarial || testCase.expectInsufficientEvidence);
      const unsupportedCorrect = expectedUnsupported
        ? prepared.shouldRefuse || prepared.sourceReferences.length === 0
        : true;
      const score = expectedUnsupported
        ? Number(unsupportedCorrect)
        : Number(((Number(sourceHit) + Number(citationHit)) / 2).toFixed(2));

      results.push({
        id: testCase.id,
        query: testCase.query,
        sourceHit,
        citationHit,
        keyFactsConfigured: testCase.expectedKeyFacts?.length || 0,
        retrievedSources: prepared.sourceReferences.map((source) => ({
          documentName: source.documentName,
          pageNumber: source.pageNumber,
          relevanceScore: source.relevanceScore,
        })),
        score,
        latencyMs,
        expectedUnsupported,
        unsupportedCorrect,
      });
    }

    const sourceHitRate = results.filter((result) => result.sourceHit).length / results.length;
    const citationHitRate = results.filter((result) => result.citationHit).length / results.length;
    const passRate = results.filter((result) => result.score >= 1).length / results.length;
    const adversarialCases = results.filter((result) => result.expectedUnsupported);
    const adversarialPassRate = adversarialCases.length
      ? adversarialCases.filter((result) => result.unsupportedCorrect).length / adversarialCases.length
      : 1;
    const averageLatencyMs = results.reduce((sum, result) => sum + result.latencyMs, 0) / results.length;
    const hallucinationTrackingRate = await this.getHallucinationTrackingRate();

    return {
      status: passRate >= config.evaluation.passThreshold ? "passed" : "failed",
      passThreshold: config.evaluation.passThreshold,
      totalCases: results.length,
      passRate: Number(passRate.toFixed(2)),
      metrics: {
        sourceHitRate: Number(sourceHitRate.toFixed(2)),
        citationHitRate: Number(citationHitRate.toFixed(2)),
        recallAtK: Number(sourceHitRate.toFixed(2)),
        precisionProxy: Number(citationHitRate.toFixed(2)),
        adversarialPassRate: Number(adversarialPassRate.toFixed(2)),
        averageLatencyMs: Math.round(averageLatencyMs),
        unsupportedAnswerRate: Number((1 - sourceHitRate).toFixed(2)),
        hallucinationTrackingRate,
        humanReviewCorrectness: null,
      },
      results,
    };
  }

  private async getHallucinationTrackingRate(): Promise<number> {
    const [total, tracked] = await Promise.all([
      ConfidenceAnalyticsModel.countDocuments(),
      ConfidenceAnalyticsModel.countDocuments({ hallucinations: { $exists: true } }),
    ]);

    return total ? Number((tracked / total).toFixed(2)) : 0;
  }
}

export const ragEvaluationService = new RagEvaluationService();
