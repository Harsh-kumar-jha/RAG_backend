/**
 * Confidence Analytics Routes
 */

import { Router } from "express";
import { confidenceAnalyticsController } from "./confidence-analytics.controller";

const router: Router = Router();

/**
 * @route GET /confidence/metrics
 * @description Get confidence metrics for a date range
 * @query startDate Optional start date
 * @query endDate Optional end date
 * @query sessionId Optional session ID filter
 */
router.get("/metrics", (req, res, next) =>
  confidenceAnalyticsController.getMetrics(req, res, next)
);

/**
 * @route GET /confidence/low-confidence
 * @description Get queries with low confidence scores
 * @query threshold Confidence threshold (default: 50)
 * @query limit Results limit (default: 20)
 */
router.get("/low-confidence", (req, res, next) =>
  confidenceAnalyticsController.getLowConfidenceQueries(req, res, next)
);

/**
 * @route GET /confidence/trend
 * @description Get confidence trend over time
 * @query interval Interval in days (default: 1)
 * @query days Number of days to analyze (default: 30)
 */
router.get("/trend", (req, res, next) =>
  confidenceAnalyticsController.getConfidenceTrend(req, res, next)
);

/**
 * @route POST /confidence/feedback/:messageId
 * @description Record user feedback for a message
 * @body rating User rating 1-5
 * @body feedback Optional feedback text
 */
router.post("/feedback/:messageId", (req, res, next) =>
  confidenceAnalyticsController.recordFeedback(req, res, next)
);

/**
 * @route GET /confidence/correlation
 * @description Get correlation between confidence scores and user feedback
 */
router.get("/correlation", (req, res, next) =>
  confidenceAnalyticsController.getFeedbackCorrelation(req, res, next)
);

export default router;
