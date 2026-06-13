import mongoose, { Schema } from "mongoose";

const LooseObject = Schema.Types.Mixed;

const EvaluationRunSchema = new Schema(
  {
    status: { type: String, enum: ["not_evaluated", "passed", "failed"], required: true },
    passThreshold: { type: Number, required: true },
    totalCases: { type: Number, required: true },
    passRate: { type: Number, required: true },
    overallScore: { type: Number, required: true },
    metrics: { type: LooseObject, required: true },
    scoreBreakdown: { type: LooseObject, required: true },
    qualityGates: { type: LooseObject, required: true },
    startedAt: { type: Date, required: true },
    completedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

const EvaluationCaseResultSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, ref: "EvaluationRun", index: true, required: true },
    caseId: { type: String, index: true, required: true },
    query: { type: String, required: true },
    category: String,
    difficulty: String,
    tags: [String],
    generatedAnswer: { type: LooseObject, required: true },
    retrievedSources: { type: [LooseObject], default: [] },
    retrievalMetrics: { type: LooseObject, required: true },
    answerMetrics: { type: LooseObject, required: true },
    faithfulness: { type: LooseObject, required: true },
    hallucination: { type: LooseObject, required: true },
    citation: { type: LooseObject, required: true },
    confidence: { type: LooseObject, required: true },
    adversarialRobustness: { type: Number, required: true },
    latencyMs: { type: Number, required: true },
    costEstimate: { type: LooseObject, required: true },
    scoreBreakdown: { type: LooseObject, required: true },
    score: { type: Number, required: true },
    passed: { type: Boolean, required: true },
    expectedUnsupported: { type: Boolean, required: true },
    unsupportedCorrect: { type: Boolean, required: true },
  },
  { timestamps: true }
);

const FaithfulnessAuditSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, ref: "EvaluationRun", index: true, required: true },
    caseId: { type: String, index: true, required: true },
    query: { type: String, required: true },
    faithfulnessScore: { type: Number, required: true },
    unsupportedClaims: { type: [LooseObject], default: [] },
    hallucinations: { type: [LooseObject], default: [] },
  },
  { timestamps: true }
);

const HallucinationAuditSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, ref: "EvaluationRun", index: true, required: true },
    caseId: { type: String, index: true, required: true },
    hallucinationScore: { type: Number, required: true },
    hallucinationCount: { type: Number, required: true },
    hallucinationSeverity: { type: String, enum: ["low", "medium", "high"], required: true },
    unsupportedClaims: { type: [LooseObject], default: [] },
  },
  { timestamps: true }
);

const ConfidenceAuditSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, ref: "EvaluationRun", index: true, required: true },
    caseId: { type: String, index: true, required: true },
    confidenceScore: { type: Number, required: true },
    actualCorrectness: { type: Number, required: true },
    expectedCalibrationError: { type: Number, required: true },
    brierScore: { type: Number, required: true },
    calibrationStatus: {
      type: String,
      enum: ["calibrated", "overconfident", "underconfident"],
      required: true,
    },
  },
  { timestamps: true }
);

EvaluationRunSchema.index({ createdAt: -1 });
EvaluationCaseResultSchema.index({ runId: 1, score: -1 });
ConfidenceAuditSchema.index({ runId: 1, calibrationStatus: 1 });

export const EvaluationRunModel = mongoose.model("EvaluationRun", EvaluationRunSchema);
export const EvaluationCaseResultModel = mongoose.model("EvaluationCaseResult", EvaluationCaseResultSchema);
export const FaithfulnessAuditModel = mongoose.model("FaithfulnessAudit", FaithfulnessAuditSchema);
export const HallucinationAuditModel = mongoose.model("HallucinationAudit", HallucinationAuditSchema);
export const ConfidenceAuditModel = mongoose.model("ConfidenceAudit", ConfidenceAuditSchema);
