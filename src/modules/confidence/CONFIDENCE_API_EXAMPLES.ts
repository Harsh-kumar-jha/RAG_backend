/**
 * Confidence Scoring System - API Examples & Documentation
 */

/**
 * EXAMPLE 1: Enhanced Chat Response with Confidence Scoring
 *
 * Endpoint: POST /chat/sessions/:id/stream
 *
 * The streaming response now includes confidence data
 */
export const EXAMPLE_STREAMING_RESPONSE = {
  // Existing fields...
  statusEvents: [
    { event: "status", data: { message: "preparing_query" } },
    { event: "status", data: { message: "retrieving_sources" } },
    {
      event: "sources",
      data: {
        sources: [
          {
            documentId: "doc_123",
            documentName: "Customs Regulations",
            documentType: "pdf",
            relevanceScore: 0.92,
            snippet: "Import duties for electronics...",
          },
        ],
      },
    },
    { event: "status", data: { message: "checking_chat_model" } },
    {
      event: "chunk",
      data: {
        content: "The import duty for smartphones is 15%...",
      },
    },
    // ... more chunks ...
    {
      event: "advisory",
      data: {
        advisory: {
          shortAnswer: "The import duty for smartphones is 15% under HS code 8517...",
          reasoning: "Based on current customs regulations...",
          sourceReferences: [],
          alternateViews: [],
          riskFlags: [],
          confidenceScore: 0.85,
          humanReviewRequired: false,
          queryType: "classification",
        },
      },
    },
    // NEW: Confidence scoring data
    {
      event: "confidence",
      data: {
        score: 86.4,
        label: "confident",
        retrievalScore: 82,
        rerankerScore: 91,
        groundednessScore: 88,
        sources: [
          {
            chunkId: "doc_123:0",
            vectorId: "vec-abc123",
            documentId: "doc_123",
            score: 0.91,
            relevanceScore: 0.92,
            snippet: "Import duties for electronics are typically...",
          },
        ],
        groundedness: {
          isGrounded: true,
          hallucinations: [],
          supportedClaims: [
            {
              claim: "The import duty is 15%",
              supportingChunks: ["doc_123:0"],
              confidence: 95,
            },
          ],
        },
      },
    },
    {
      event: "complete",
      data: {
        complete: true,
        sessionId: "session_123",
      },
    },
  ],
};

/**
 * EXAMPLE 2: Confidence Metrics API
 *
 * Endpoint: GET /analytics/confidence/metrics?startDate=2024-01-01&endDate=2024-01-31
 */
export const EXAMPLE_METRICS_RESPONSE = {
  status: true,
  data: {
    totalQueries: 1250,
    averageConfidence: 76.4,
    distributionByLabel: {
      highly_confident: 450, // 36%
      confident: 520, // 42%
      partial_confidence: 230, // 18%
      low_confidence: 50, // 4%
    },
    averageComponentScores: {
      retrieval: 78.5,
      reranker: 81.2,
      groundedness: 72.3,
    },
    hallucinations: {
      average: 0.32, // Average hallucinations per query
      queries: [
        "What are the latest tariff rates for...",
        "Can you explain the new classification rules...",
      ],
    },
    topHallucinations: [
      {
        claim: "HS code 1234.56 applies to all electronic components",
        count: 12,
        avgConfidence: 68.5,
      },
      {
        claim: "Import tax rates never change",
        count: 8,
        avgConfidence: 62.3,
      },
    ],
  },
};

/**
 * EXAMPLE 3: Low Confidence Queries
 *
 * Endpoint: GET /analytics/confidence/low-confidence?threshold=50&limit=10
 */
export const EXAMPLE_LOW_CONFIDENCE_RESPONSE = {
  status: true,
  data: {
    threshold: 50,
    total: 3,
    queries: [
      {
        query: "What is the exact classification for hybrid items?",
        confidence: 45.2,
        label: "low_confidence",
        sessionId: "session_101",
        createdAt: "2024-01-28T10:30:00Z",
      },
      {
        query: "How does the new trade agreement affect duties?",
        confidence: 48.7,
        label: "low_confidence",
        sessionId: "session_102",
        createdAt: "2024-01-27T14:15:00Z",
      },
    ],
  },
};

/**
 * EXAMPLE 4: Confidence Trend Over Time
 *
 * Endpoint: GET /analytics/confidence/trend?interval=1&days=30
 */
export const EXAMPLE_TREND_RESPONSE = {
  status: true,
  data: {
    period: { days: 30, intervalDays: 1 },
    trend: [
      {
        date: "2024-01-01",
        averageConfidence: 72.3,
        queryCount: 42,
      },
      {
        date: "2024-01-02",
        averageConfidence: 74.1,
        queryCount: 51,
      },
      {
        date: "2024-01-03",
        averageConfidence: 76.8,
        queryCount: 48,
      },
      // ... more days ...
      {
        date: "2024-01-31",
        averageConfidence: 78.5,
        queryCount: 55,
      },
    ],
  },
};

/**
 * EXAMPLE 5: Record User Feedback
 *
 * Endpoint: POST /analytics/confidence/feedback/msg_123
 */
export const EXAMPLE_FEEDBACK_REQUEST = {
  rating: 5,
  feedback: "This answer was very accurate and helpful",
};

export const EXAMPLE_FEEDBACK_RESPONSE = {
  status: true,
  message: "Feedback recorded successfully",
};

/**
 * EXAMPLE 6: Confidence-Feedback Correlation
 *
 * Endpoint: GET /analytics/confidence/correlation
 */
export const EXAMPLE_CORRELATION_RESPONSE = {
  status: true,
  data: {
    positive: 380, // Rating 4-5
    negative: 45, // Rating 1-2
    neutral: 98, // Rating 3
    avgConfidenceByRating: {
      1: 32.5,
      2: 48.3,
      3: 65.2,
      4: 78.9,
      5: 89.4,
    },
  },
};

/**
 * ENVIRONMENT VARIABLES FOR CONFIGURATION
 */
export const ENVIRONMENT_VARIABLES = {
  // Enable/disable confidence scoring
  CONFIDENCE_SCORING_ENABLED: "true",

  // Retrieval confidence thresholds
  CONFIDENCE_RETRIEVAL_MIN_SIMILARITY: "0.5",
  CONFIDENCE_RETRIEVAL_TOP_K: "6",

  // Reranker configuration
  CONFIDENCE_RERANKER_MIN_SCORE: "0.65",
  CONFIDENCE_RERANKER_TOP_K: "3",
  RERANKER_TYPE: "heuristic", // 'heuristic', 'groq', 'remote'
  RERANKER_TIMEOUT_MS: "30000",
  RERANKER_RETRIES: "2",

  // Groundedness validation
  CONFIDENCE_GROUNDEDNESS_MIN_SCORE: "0.7",
  CONFIDENCE_GROUNDEDNESS_MIN_SUPPORT_RATIO: "0.8",
  GROUNDEDNESS_VALIDATOR_MODEL: "llama-3.1-8b-instant",
  GROUNDEDNESS_VALIDATOR_TIMEOUT_MS: "60000",

  // Confidence scoring weights
  CONFIDENCE_WEIGHT_RETRIEVAL: "0.5",
  CONFIDENCE_WEIGHT_RERANKER: "0.3",
  CONFIDENCE_WEIGHT_GROUNDEDNESS: "0.2",

  // Final confidence threshold
  CONFIDENCE_FINAL_MIN_SCORE: "50",
};

/**
 * PRODUCTION INTEGRATION CHECKLIST
 */
export const PRODUCTION_CHECKLIST = [
  "✅ All config variables set in .env",
  "✅ Groq API key configured and Ollama BGE-M3 model available",
  "✅ MongoDB indexes created for analytics",
  "✅ Confidence module exported in main app.ts",
  "✅ Analytics routes mounted on /api/analytics/confidence",
  "✅ Streaming service updated to calculate confidence",
  "✅ Error handling in place for all confidence services",
  "✅ Logging configured for confidence scoring",
  "✅ API rate limiting applied to analytics endpoints",
  "✅ User feedback mechanism tested",
  "✅ Monitor confidence metrics for model degradation",
  "✅ Set up alerts for low confidence queries",
  "✅ Document custom thresholds for your domain",
];

/**
 * PERFORMANCE OPTIMIZATION TIPS
 */
export const PERFORMANCE_TIPS = [
  "Use heuristic reranker for < 100ms latency (default)",
  "Cache embeddings for frequently asked questions",
  "Batch confidence calculations during off-peak hours",
  "Set MongoDB indexes on confidence analytics queries",
  "Monitor Groq latency during groundedness validation",
  "Implement circuit breaker for remote reranker service",
  "Use query rewriting to improve retrieval quality",
  "Deduplicate chunks before reranking to reduce LLM calls",
];

/**
 * MONITORING & ALERTS
 */
export const MONITORING_RECOMMENDATIONS = {
  metrics: [
    "Average confidence score (should be > 70)",
    "% of queries below threshold (should be < 5%)",
    "Hallucination rate (should be < 10%)",
    "Reranker processing time (should be < 100ms)",
    "Groundedness validation time (should be < 2s)",
  ],
  alerts: [
    {
      name: "Low Average Confidence",
      condition: "average_confidence < 60",
      action: "Review retrieval quality and model performance",
    },
    {
      name: "High Hallucination Rate",
      condition: "hallucination_rate > 20%",
      action: "Retrain model or improve context relevance",
    },
    {
      name: "Slow Reranker",
      condition: "reranker_latency_p95 > 500ms",
      action: "Scale reranker service or switch to heuristic mode",
    },
  ],
};
