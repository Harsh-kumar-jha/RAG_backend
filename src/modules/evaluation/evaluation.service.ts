import fs from "fs";
import path from "path";
import { config, logger } from "../../shared/config";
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
          unsupportedAnswerRate: 0,
          humanReviewCorrectness: null,
        },
        results: [],
      };
    }

    const results = [];

    for (const testCase of cases) {
      const prepared = await advisoryRagService.prepareQuery(
        testCase.query,
        "000000000000000000000000",
        testCase.filters
      );

      const sourceHit = testCase.expectedSourceDocument
        ? prepared.sourceReferences.some((source) =>
          source.documentName.toLowerCase().includes(testCase.expectedSourceDocument!.toLowerCase())
        )
        : prepared.sourceReferences.length > 0;

      const citationHit = testCase.expectedPageNumber
        ? prepared.sourceReferences.some((source) => source.pageNumber === testCase.expectedPageNumber)
        : sourceHit;

      const score = Number(((Number(sourceHit) + Number(citationHit)) / 2).toFixed(2));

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
      });
    }

    const sourceHitRate = results.filter((result) => result.sourceHit).length / results.length;
    const citationHitRate = results.filter((result) => result.citationHit).length / results.length;
    const passRate = results.filter((result) => result.score >= 1).length / results.length;

    return {
      status: passRate >= config.evaluation.passThreshold ? "passed" : "failed",
      passThreshold: config.evaluation.passThreshold,
      totalCases: results.length,
      passRate: Number(passRate.toFixed(2)),
      metrics: {
        sourceHitRate: Number(sourceHitRate.toFixed(2)),
        citationHitRate: Number(citationHitRate.toFixed(2)),
        unsupportedAnswerRate: Number((1 - sourceHitRate).toFixed(2)),
        humanReviewCorrectness: null,
      },
      results,
    };
  }
}

export const ragEvaluationService = new RagEvaluationService();
