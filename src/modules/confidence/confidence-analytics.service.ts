/**
 * Confidence Analytics Service
 * Query and analyze confidence metrics
 */

import { logger } from "../../shared/config";
import { ConfidenceAnalyticsModel } from "../chat/confidence-analytics.model";
import { ConfidenceLabel } from "./confidence.interface";
import { PipelineStage } from "mongoose";

export interface ConfidenceMetricsRange {
  startDate?: Date;
  endDate?: Date;
  sessionId?: string;
}

export interface ConfidenceAnalyticsResult {
  totalQueries: number;
  averageConfidence: number;
  distributionByLabel: Record<ConfidenceLabel, number>;
  averageComponentScores: {
    retrieval: number;
    reranker: number;
    groundedness: number;
  };
  hallucinations: {
    average: number;
    queries: string[];
  };
  topHallucinations: Array<{ claim: string; count: number; avgConfidence: number }>;
}

export class ConfidenceAnalyticsService {
  /**
   * Get confidence metrics for a date range
   */
  async getConfidenceMetrics(
    range: ConfidenceMetricsRange
  ): Promise<ConfidenceAnalyticsResult> {
    try {
      const filter: any = {};

      if (range.startDate) {
        filter.createdAt = { $gte: range.startDate };
      }

      if (range.endDate) {
        if (!filter.createdAt) filter.createdAt = {};
        filter.createdAt.$lte = range.endDate;
      }

      if (range.sessionId) {
        filter.sessionId = range.sessionId;
      }

      const records = await ConfidenceAnalyticsModel.find(filter).lean();

      if (records.length === 0) {
        return {
          totalQueries: 0,
          averageConfidence: 0,
          distributionByLabel: {
            highly_confident: 0,
            confident: 0,
            partial_confidence: 0,
            low_confidence: 0,
          },
          averageComponentScores: {
            retrieval: 0,
            reranker: 0,
            groundedness: 0,
          },
          hallucinations: {
            average: 0,
            queries: [],
          },
          topHallucinations: [],
        };
      }

      // Calculate distribution
      const distribution: Record<ConfidenceLabel, number> = {
        highly_confident: 0,
        confident: 0,
        partial_confidence: 0,
        low_confidence: 0,
      };

      let totalRetrieval = 0;
      let totalReranker = 0;
      let totalGroundedness = 0;
      let totalHallucinations = 0;
      const hallucinations: Map<string, { count: number; totalConfidence: number }> = new Map();

      for (const record of records) {
        distribution[record.confidenceLabel]++;

        totalRetrieval += record.retrievalScore || 0;
        totalReranker += record.rerankerScore || 0;
        totalGroundedness += record.groundednessScore || 0;

        if (record.hallucinations) {
          totalHallucinations += record.hallucinations.length;

          for (const hallucination of record.hallucinations) {
            const key = hallucination.claim;
            if (!hallucinations.has(key)) {
              hallucinations.set(key, { count: 0, totalConfidence: 0 });
            }
            const entry = hallucinations.get(key)!;
            entry.count++;
            entry.totalConfidence += hallucination.confidence || 0;
          }
        }
      }

      // Build result
      const result: ConfidenceAnalyticsResult = {
        totalQueries: records.length,
        averageConfidence:
          records.reduce((sum, r) => sum + r.finalConfidence, 0) / records.length,
        distributionByLabel: {
          highly_confident: distribution.highly_confident,
          confident: distribution.confident,
          partial_confidence: distribution.partial_confidence,
          low_confidence: distribution.low_confidence,
        },
        averageComponentScores: {
          retrieval: totalRetrieval / records.length,
          reranker: totalReranker / records.length,
          groundedness: totalGroundedness / records.length,
        },
        hallucinations: {
          average: totalHallucinations / records.length,
          queries: records
            .filter((r) => r.hallucinations && r.hallucinations.length > 0)
            .map((r) => r.query)
            .slice(0, 10),
        },
        topHallucinations: Array.from(hallucinations.entries())
          .map(([claim, data]) => ({
            claim,
            count: data.count,
            avgConfidence: data.totalConfidence / data.count,
          }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10),
      };

      logger.info(`Retrieved confidence metrics for ${ records.length } queries`);
      return result;
    } catch (error) {
      logger.error("Error retrieving confidence metrics:", error);
      throw error;
    }
  }

  /**
   * Get queries below confidence threshold
   */
  async getLowConfidenceQueries(
    threshold: number = 50,
    limit: number = 20
  ): Promise<
    Array<{
      query: string;
      confidence: number;
      label: ConfidenceLabel;
      sessionId: string;
      createdAt: Date;
    }>
  > {
    try {
      const records = await ConfidenceAnalyticsModel.find({
        finalConfidence: { $lt: threshold },
      })
        .sort({ finalConfidence: 1 })
        .limit(limit)
        .select("query finalConfidence confidenceLabel sessionId createdAt")
        .lean();

      return records.map((r: any) => ({
        query: r.query,
        confidence: r.finalConfidence,
        label: r.confidenceLabel,
        sessionId: r.sessionId,
        createdAt: r.createdAt,
      }));
    } catch (error) {
      logger.error("Error retrieving low confidence queries:", error);
      throw error;
    }
  }

  /**
   * Get confidence trend over time
   */
  async getConfidenceTrend(
    intervalDays: number = 1,
    days: number = 30
  ): Promise<
    Array<{
      date: Date;
      averageConfidence: number;
      queryCount: number;
    }>
  > {
    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      const pipeline: PipelineStage[] = [
        {
          $match: {
            createdAt: { $gte: startDate },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
              },
            },
            averageConfidence: { $avg: "$finalConfidence" },
            count: { $sum: 1 },
          },
        },
        {
          $sort: { _id: 1 as const },
        },
      ];

      const results = await ConfidenceAnalyticsModel.aggregate(pipeline);

      return results.map((r) => ({
        date: new Date(r._id),
        averageConfidence: Math.round(r.averageConfidence * 100) / 100,
        queryCount: r.count,
      }));
    } catch (error) {
      logger.error("Error calculating confidence trend:", error);
      throw error;
    }
  }

  /**
   * Store user feedback for a query
   */
  async recordUserFeedback(
    messageId: string,
    rating: 1 | 2 | 3 | 4 | 5,
    feedback?: string
  ): Promise<void> {
    try {
      await ConfidenceAnalyticsModel.updateOne(
        { messageId },
        {
          $set: {
            userFeedback: {
              rating,
              feedback: feedback || "",
            },
          },
        }
      );

      logger.info(
        `User feedback recorded for message ${ messageId }: rating=${ rating }`
      );
    } catch (error) {
      logger.error("Error recording user feedback:", error);
      throw error;
    }
  }

  /**
   * Correlate confidence score with user feedback
   */
  async getConfidenceFeedbackCorrelation(): Promise<{
    positive: number;
    negative: number;
    neutral: number;
    avgConfidenceByRating: Record<number, number>;
  }> {
    try {
      const records = await ConfidenceAnalyticsModel.find({
        userFeedback: { $exists: true },
      }).lean();

      let positive = 0;
      let negative = 0;
      let neutral = 0;
      const confidenceByRating: Map<number, number[]> = new Map();

      for (const record of records) {
        if (!record.userFeedback) continue;

        const rating = record.userFeedback.rating;
        if (rating >= 4) positive++;
        else if (rating <= 2) negative++;
        else neutral++;

        if (!confidenceByRating.has(rating)) {
          confidenceByRating.set(rating, []);
        }
        confidenceByRating.get(rating)!.push(record.finalConfidence);
      }

      const avgConfidenceByRating: Record<number, number> = {};
      for (const [rating, scores] of confidenceByRating.entries()) {
        avgConfidenceByRating[rating] =
          scores.reduce((a, b) => a + b, 0) / scores.length;
      }

      return {
        positive,
        negative,
        neutral,
        avgConfidenceByRating,
      };
    } catch (error) {
      logger.error("Error calculating confidence-feedback correlation:", error);
      throw error;
    }
  }
}

export const confidenceAnalyticsService = new ConfidenceAnalyticsService();
