/**
 * Confidence Analytics Schema
 * Track confidence metrics and user feedback over time
 */

import mongoose, { Schema, Document as MongoDocument } from "mongoose";
import { ConfidenceAnalyticsRecord } from "../confidence/confidence.interface";

export interface IConfidenceAnalytics extends Omit<ConfidenceAnalyticsRecord, "createdAt">, MongoDocument {
  _id: mongoose.Types.ObjectId;
}

const ConfidenceAnalyticsSchema = new Schema<IConfidenceAnalytics>(
  {
    sessionId: { type: String, required: true, index: true },
    messageId: { type: String, required: true, index: true },
    query: { type: String, required: true },
    finalConfidence: { type: Number, required: true, min: 0, max: 100, index: true },
    confidenceLabel: {
      type: String,
      required: true,
      enum: ["highly_confident", "confident", "partial_confidence", "low_confidence"],
      index: true,
    },
    retrievalScore: { type: Number, min: 0, max: 100 },
    rerankerScore: { type: Number, min: 0, max: 100 },
    groundednessScore: { type: Number, min: 0, max: 100 },
    hallucinations: [
      {
        claim: String,
        confidence: Number,
        reason: String,
      },
    ],
    supportedClaims: [
      {
        claim: String,
        supportingChunks: [String],
        confidence: Number,
      },
    ],
    processingTimeMs: { type: Number, index: true },
    userFeedback: {
      rating: { type: Number, min: 1, max: 5 },
      feedback: String,
    },
  },
  { timestamps: true }
);

// Index for analytics queries
ConfidenceAnalyticsSchema.index({ createdAt: -1 });
ConfidenceAnalyticsSchema.index({ finalConfidence: 1, createdAt: -1 });
ConfidenceAnalyticsSchema.index({ confidenceLabel: 1, createdAt: -1 });

export const ConfidenceAnalyticsModel = mongoose.model<IConfidenceAnalytics>(
  "ConfidenceAnalytics",
  ConfidenceAnalyticsSchema
);
