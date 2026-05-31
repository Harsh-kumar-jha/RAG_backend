import mongoose, { Schema, Document as MongoDocument } from "mongoose";
import { AdvisoryResponse } from "./chat.interface";

// ─── Chat Session ─────────────────────────────────────────────────────────────

export interface IChatSession extends MongoDocument {
  _id: mongoose.Types.ObjectId;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  messageCount: number;
  filters?: {
    documentTypes?: string[];
    tags?: string[];
  };
}

const ChatSessionSchema = new Schema<IChatSession>(
  {
    title: { type: String, required: true },
    messageCount: { type: Number, default: 0 },
    filters: {
      documentTypes: { type: [String], default: [] },
      tags: { type: [String], default: [] },
    },
  },
  { timestamps: true }
);

export const ChatSessionModel = mongoose.model<IChatSession>("ChatSession", ChatSessionSchema);

// ─── Chat Message ─────────────────────────────────────────────────────────────

export interface RetrievedChunkRecord {
  vectorId: string;
  chunkId: string;
  documentId: string;
  chunkIndex: number;
}

export interface IChatMessage extends MongoDocument {
  _id: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  role: "user" | "assistant";
  content: string;
  advisory?: AdvisoryResponse;
  retrievedChunks?: RetrievedChunkRecord[];
  confidence?: {
    finalScore: number;
    label: "highly_confident" | "confident" | "partial_confidence" | "low_confidence";
    retrievalScore: number;
    rerankerScore: number;
    groundednessScore: number;
    hallucinations: Array<{
      claim: string;
      confidence: number;
      reason: string;
    }>;
    supportedClaims: Array<{
      claim: string;
      supportingChunks: string[];
      confidence: number;
    }>;
    processingTimeMs: number;
  };
  createdAt: Date;
}

const ChatMessageSchema = new Schema<IChatMessage>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "ChatSession", required: true, index: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    advisory: { type: Schema.Types.Mixed },
    retrievedChunks: {
      type: [
        {
          vectorId: { type: String, required: true },
          chunkId: { type: String, required: true, index: true },
          documentId: { type: String, required: true },
          chunkIndex: { type: Number, required: true },
        },
      ],
      default: [],
    },
    confidence: {
      type: {
        finalScore: { type: Number, min: 0, max: 100 },
        label: {
          type: String,
          enum: ["highly_confident", "confident", "partial_confidence", "low_confidence"],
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
        processingTimeMs: Number,
      },
      default: undefined,
    },
  },
  { timestamps: true }
);

export const ChatMessageModel = mongoose.model<IChatMessage>("ChatMessage", ChatMessageSchema);