/**
 * Confidence Analytics Controller
 * Endpoints for confidence metrics and analytics
 */

import { Request, Response, NextFunction } from "express";
import { confidenceAnalyticsService } from "./confidence-analytics.service";
import { logger } from "../../shared/config";

export class ConfidenceAnalyticsController {
  /**
   * GET /analytics/confidence/metrics
   * Get confidence metrics for a date range
   */
  async getMetrics(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { startDate, endDate, sessionId } = req.query;

      const metrics = await confidenceAnalyticsService.getConfidenceMetrics({
        startDate: startDate ? new Date(startDate as string) : undefined,
        endDate: endDate ? new Date(endDate as string) : undefined,
        sessionId: sessionId as string | undefined,
      });

      res.json({ status: true, data: metrics });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * GET /analytics/confidence/low-confidence
   * Get queries with low confidence scores
   */
  async getLowConfidenceQueries(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const threshold = Number(req.query.threshold as string) || 50;
      const limit = Number(req.query.limit as string) || 20;

      const queries = await confidenceAnalyticsService.getLowConfidenceQueries(
        threshold,
        limit
      );

      res.json({
        status: true,
        data: {
          threshold,
          queries,
          total: queries.length,
        },
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * GET /analytics/confidence/trend
   * Get confidence trend over time
   */
  async getConfidenceTrend(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const intervalDays = Number(req.query.interval as string) || 1;
      const days = Number(req.query.days as string) || 30;

      const trend = await confidenceAnalyticsService.getConfidenceTrend(
        intervalDays,
        days
      );

      res.json({
        status: true,
        data: {
          period: { days, intervalDays },
          trend,
        },
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * POST /analytics/confidence/feedback/:messageId
   * Record user feedback for a message
   */
  async recordFeedback(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { messageId } = req.params;
      const { rating, feedback } = req.body;
      const parsedRating = Number(rating);
      const safeMessageId = Array.isArray(messageId) ? messageId[0] : messageId;

      if (!safeMessageId || !Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
        res.status(400).json({
          status: false,
          message: "Rating must be between 1 and 5",
        });
        return;
      }

      await confidenceAnalyticsService.recordUserFeedback(
        safeMessageId,
        parsedRating as 1 | 2 | 3 | 4 | 5,
        feedback
      );

      res.json({
        status: true,
        message: "Feedback recorded successfully",
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * GET /analytics/confidence/correlation
   * Get correlation between confidence scores and user feedback
   */
  async getFeedbackCorrelation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const correlation =
        await confidenceAnalyticsService.getConfidenceFeedbackCorrelation();

      res.json({
        status: true,
        data: correlation,
      });
    } catch (error: any) {
      next(error);
    }
  }
}

export const confidenceAnalyticsController = new ConfidenceAnalyticsController();
