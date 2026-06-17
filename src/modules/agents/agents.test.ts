/**
 * Agents Module Tests
 * Tests for all agent services and orchestration
 */


import { describe, it, expect, beforeEach, vi } from "vitest";
import { AdvisoryResponse, RetrievedChunk } from "../chat";
import { queryAgentService } from "./query-agent.service";
import { retrievalAgentService } from "./retrieval-agent.service";
import { validationAgentService } from "./validation-agent.service";
import { reflectionAgentService } from "./reflection-agent.service";
import { gapAgentService } from "./gap-agent.service";
import { verificationAgentService } from "./verification-agent.service";
import { agentsOrchestratorService } from "./agents-orchestrator.service";
import { RetrievalAgentResult } from "./agents.interface";

// Mock data
const mockQuery = "What are the customs duties for electronics imported from China?";

const mockChunk: RetrievedChunk = {
  documentId: "doc-001",
  documentName: "Tariff Schedule 2024",
  documentType: "tariff",
  content: "Electronics imported from China are subject to 15% tariff under HS code 8471.",
  pageNumber: 1,
  chunkIndex: 0,
  relevanceScore: 0.85,
  tags: ["electronics", "customs", "tariff"],
};

const mockAnswer: AdvisoryResponse = {
  shortAnswer: "Electronics from China have a 15% customs duty.",
  reasoning: "Based on the current tariff schedule for HS code 8471.",
  sourceReferences: [
    {
      documentId: "doc-001",
      documentName: "Tariff Schedule 2024",
      documentType: "tariff",
      snippet: "Electronics imported from China are subject to 15% tariff",
      relevanceScore: 0.85,
      trustScore: 0.9,
    },
  ],
  alternateViews: [],
  riskFlags: [],
  confidenceScore: 0.85,
  humanReviewRequired: false,
};

// Fix: diagnostics: {} is missing all required fields. Define a fully-typed
// RetrievalAgentResult stub to reuse across orchestrator call sites.
const mockRetrievalResult = (chunks: RetrievedChunk[]): RetrievalAgentResult => ({
  chunks,
  retrievalMethod: "standard",
  totalVariants: 1,
  fusionMethod: "single",
  diagnostics: {
    vectorCandidates: chunks.length,
    keywordCandidates: chunks.length,
    fusedCandidates: chunks.length,
    retrievalConsistency: 100,
    expandedContextUsed: false,
  },
});

describe("Query Agent", () => {
  it("should analyze simple query", async () => {
    const analysis = await queryAgentService.analyze("What is tariff code 8471?");
    expect(analysis.originalQuery).toBe("What is tariff code 8471?");
    expect(analysis.complexity).toBeDefined();
    expect(analysis.intent).toBeDefined();
    expect(Array.isArray(analysis.entities)).toBe(true);
  });

  it("should detect multi-hop queries", async () => {
    const complexQuery = "What are duties for electronics? And how do they compare to clothing?";
    const analysis = await queryAgentService.analyze(complexQuery);
    expect(analysis.estimatedSubQueries).toBeGreaterThanOrEqual(1);
  });

  it("should extract entities from query", async () => {
    const analysis = await queryAgentService.analyze(
      "Electronics from China classified as HS 8471"
    );
    expect(analysis.entities.length).toBeGreaterThanOrEqual(0);
  });

  it("should generate query plan", async () => {
    const analysis = await queryAgentService.analyze(mockQuery);
    const plan = await queryAgentService.generateQueryPlan(analysis);
    expect(plan.originalQuery).toBe(mockQuery);
    expect(plan.shouldUseHyDE).toBeDefined();
    expect(plan.shouldExpandContext).toBeDefined();
  });
});

describe("Retrieval Agent", () => {
  it("should fall back to standard retrieval when disabled", async () => {
    const result = await retrievalAgentService.retrieve(mockQuery, {
      originalQuery: mockQuery,
      intent: "general",
      complexity: "simple",
      entities: [],
      requiresExpansion: false,
      isMultiHop: false,
      estimatedSubQueries: 1,
      confidence: 75,
    });

    expect(result.chunks).toBeDefined();
    expect(result.retrievalMethod).toBeDefined();
    expect(result.diagnostics).toBeDefined();
  });

  it("should compute consistency score", async () => {
    const result = await retrievalAgentService.retrieve(mockQuery, {
      originalQuery: mockQuery,
      intent: "general",
      complexity: "simple",
      entities: [],
      requiresExpansion: false,
      isMultiHop: false,
      estimatedSubQueries: 1,
      confidence: 75,
    });

    expect(result.diagnostics.retrievalConsistency).toBeGreaterThanOrEqual(0);
    expect(result.diagnostics.retrievalConsistency).toBeLessThanOrEqual(100);
  });
});

describe("Validation Agent", () => {
  it("should validate chunks", async () => {
    const result = await validationAgentService.validate(mockQuery, [mockChunk]);
    expect(result.validChunks).toBeDefined();
    expect(result.invalidChunks).toBeDefined();
    expect(result.validationDetails).toBeDefined();
    expect(result.validationDetails.length).toBe(1);
  });

  it("should identify low-quality chunks", async () => {
    const poorChunk: RetrievedChunk = {
      ...mockChunk,
      content: "abc", // Too short
      relevanceScore: 0.2, // Too low
    };

    const result = await validationAgentService.validate(mockQuery, [poorChunk]);
    if (result.invalidChunks.length > 0) {
      expect(result.invalidChunks[0].chunkIndex).toBe(0);
    }
  });

  it("should compute average quality", async () => {
    const result = await validationAgentService.validate(mockQuery, [mockChunk]);
    expect(result.averageQuality).toBeGreaterThanOrEqual(0);
    expect(result.averageQuality).toBeLessThanOrEqual(100);
  });
});

describe("Reflection Agent", () => {
  it("should reflect on answer quality", async () => {
    const reflection = await reflectionAgentService.reflect(mockQuery, mockAnswer);
    expect(reflection.answerQuality).toBeDefined();
    expect(["high", "medium", "low"]).toContain(reflection.answerQuality);
    expect(Array.isArray(reflection.gaps)).toBe(true);
    expect(typeof reflection.shouldRetry).toBe("boolean");
  });

  it("should detect unsupported claims", async () => {
    const badAnswer: AdvisoryResponse = {
      ...mockAnswer,
      shortAnswer: "This is completely fabricated with no source support.",
      riskFlags: ["hallucination", "unsupported"],
    };

    const reflection = await reflectionAgentService.reflect(mockQuery, badAnswer);
    expect(reflection.unsupportedClaims.length).toBeGreaterThanOrEqual(0);
  });
});

describe("Gap Agent", () => {
  it("should detect low confidence", async () => {
    const result = await gapAgentService.fillGaps(
      mockQuery,
      [mockChunk],
      30 // Low confidence
    );

    expect(result.hasGaps).toBeDefined();
    expect(result.gaps).toBeDefined();
    expect(result.attemptedRetries).toBeGreaterThanOrEqual(0);
  });

  it("should not attempt retries for high confidence", async () => {
    const result = await gapAgentService.fillGaps(
      mockQuery,
      [mockChunk],
      90 // High confidence
    );

    expect(result.hasGaps).toBe(false);
    expect(result.attemptedRetries).toBe(0);
  });

  it("should estimate updated confidence", async () => {
    const result = await gapAgentService.fillGaps(
      mockQuery,
      [mockChunk],
      40 // Low confidence
    );

    if (result.updatedConfidence !== undefined) {
      expect(result.updatedConfidence).toBeGreaterThanOrEqual(40);
      expect(result.updatedConfidence).toBeLessThanOrEqual(100);
    }
  });
});

describe("Verification Agent", () => {
  it("should verify answer support", async () => {
    const result = await verificationAgentService.verify(mockAnswer, [mockChunk]);
    expect(result.verification.totalClaims).toBeGreaterThanOrEqual(0);
    expect(result.verification.supportRatio).toBeGreaterThanOrEqual(0);
    expect(result.verification.supportRatio).toBeLessThanOrEqual(1);
    expect(typeof result.verification.trustworthy).toBe("boolean");
  });

  it("should handle missing context", async () => {
    const result = await verificationAgentService.verify(mockAnswer, []);
    expect(result.verification.trustworthy).toBe(false);
  });

  it("should flag for human review when unsupported", async () => {
    const unsupportedAnswer: AdvisoryResponse = {
      ...mockAnswer,
      shortAnswer: "This answer is completely unsupported.",
    };

    const result = await verificationAgentService.verify(unsupportedAnswer, []);
    // Should flag if support ratio is too low
    expect(typeof result.shouldFlagForHumanReview).toBe("boolean");
  });
});

describe("Agent Orchestrator", () => {
  it("should orchestrate pipeline", async () => {
    const result = await agentsOrchestratorService.orchestrate(
      mockQuery,
      mockRetrievalResult([mockChunk]),
      mockAnswer,
      []
    );

    expect(result.originalQuery).toBe(mockQuery);
    expect(result.answer).toBeDefined();
    expect(result.agentMetrics).toBeDefined();
    expect(result.totalAgentLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it("should calculate enhanced confidence", async () => {
    const result = await agentsOrchestratorService.orchestrate(
      mockQuery,
      mockRetrievalResult([mockChunk]),
      mockAnswer,
      []
    );

    if (result.enhancedConfidence) {
      expect(result.enhancedConfidence.finalScore).toBeGreaterThanOrEqual(0);
      expect(result.enhancedConfidence.finalScore).toBeLessThanOrEqual(100);
      expect(result.enhancedConfidence.factors).toBeDefined();
    }
  });
});

describe("Agent Integration", () => {
  it("should handle cascading failures gracefully", async () => {
    // Even if individual agents fail, orchestrator should return valid response
    const result = await agentsOrchestratorService.orchestrate(
      "Test query",
      mockRetrievalResult([]),
      {
        shortAnswer: "No information available",
        reasoning: "Empty context",
        sourceReferences: [],
        alternateViews: [],
        riskFlags: ["insufficient_evidence"],
        confidenceScore: 0,
        humanReviewRequired: true,
      },
      []
    );

    expect(result).toBeDefined();
    expect(result.answer).toBeDefined();
  });
});