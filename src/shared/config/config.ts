import dotenv from "dotenv";
dotenv.config();

export const config = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number(process.env.PORT) || 5000,

  mongodb: {
    uri: process.env.MONGODB_URI || "mongodb://admin:admin123@127.0.0.1:27017/customs_advisory?authSource=admin",
  },

  qdrant: {
    url: process.env.QDRANT_URL || "http://localhost:6333",
    apiKey: process.env.QDRANT_API_KEY || "",
    collectionName: process.env.QDRANT_COLLECTION_NAME || "customs_documents",
    vectorSize: Number(process.env.QDRANT_VECTOR_SIZE) || 1024,
    timeoutMs: Number(process.env.QDRANT_TIMEOUT_MS) || 30000,
    searchTimeoutMs: Number(process.env.QDRANT_SEARCH_TIMEOUT_MS) || 30000,
    indexingTimeoutMs: Number(process.env.QDRANT_INDEXING_TIMEOUT_MS) || 120000,
    retries: Number(process.env.QDRANT_RETRIES) || 3,
    retryBaseDelayMs: Number(process.env.QDRANT_RETRY_BASE_DELAY_MS) || 250,
    circuitBreakerFailureThreshold: Number(process.env.QDRANT_CIRCUIT_BREAKER_FAILURE_THRESHOLD) || 5,
    circuitBreakerCooldownMs: Number(process.env.QDRANT_CIRCUIT_BREAKER_COOLDOWN_MS) || 30000,
    slowQueryThresholdMs: Number(process.env.QDRANT_SLOW_QUERY_THRESHOLD_MS) || 1000,
    useNamedVectors: process.env.QDRANT_USE_NAMED_VECTOR === "true",
    vectorName: process.env.QDRANT_VECTOR_NAME || "dense",
    enableSparseVectors: process.env.QDRANT_ENABLE_SPARSE_VECTORS === "true",
    sparseVectorName: process.env.QDRANT_SPARSE_VECTOR_NAME || "bm25",
    hnswM: Number(process.env.QDRANT_HNSW_M) || 32,
    hnswEfConstruct: Number(process.env.QDRANT_HNSW_EF_CONSTRUCT) || 200,
    defaultSegmentNumber: Number(process.env.QDRANT_DEFAULT_SEGMENT_NUMBER) || 8,
    quantizationEnabled: process.env.QDRANT_QUANTIZATION_ENABLED === "true",
    quantizationAlwaysRam: process.env.QDRANT_QUANTIZATION_ALWAYS_RAM !== "false",
    quantizationQuantile: Number(process.env.QDRANT_QUANTIZATION_QUANTILE) || 0.99,
    replicationFactor: Number(process.env.QDRANT_REPLICATION_FACTOR) || 1,
    writeConsistencyFactor: Number(process.env.QDRANT_WRITE_CONSISTENCY_FACTOR) || 1,
  },

  upload: {
    maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB) || 50,
    uploadDir: process.env.UPLOAD_DIR || "uploads",
  },

  rag: {
    topK: Number(process.env.RAG_TOP_K) || 6,
    llmContextTopK: Number(process.env.RAG_LLM_CONTEXT_TOP_K) || 10,
    maxContextChars: Number(process.env.RAG_MAX_CONTEXT_CHARS) || 12000,
    maxContextCharsPerChunk: Number(process.env.RAG_MAX_CONTEXT_CHARS_PER_CHUNK) || 4096,
    historyPairs: Number(process.env.RAG_HISTORY_PAIRS) || 0,
    scoreThreshold: Number(process.env.RAG_SCORE_THRESHOLD) || 0.4,
    confidenceThreshold: Number(process.env.RAG_CONFIDENCE_THRESHOLD) || 0.9,
    chunkSize: Number(process.env.CHUNK_SIZE) || 400,
    chunkOverlap: Number(process.env.CHUNK_OVERLAP) || 50,
  },

  retrieval: {
    vectorWeight: Number(process.env.HYBRID_VECTOR_WEIGHT) || 0.7,
    keywordWeight: Number(process.env.HYBRID_KEYWORD_WEIGHT) || 0.3,
    keywordEnabled: process.env.KEYWORD_SEARCH_ENABLED !== "false",
    keywordCandidateLimit: Number(process.env.KEYWORD_CANDIDATE_LIMIT) || 500,
    keywordPageSize: Number(process.env.KEYWORD_PAGE_SIZE) || 128,
    keywordMaxPages: Number(process.env.KEYWORD_MAX_PAGES) || 4,
    rerankCandidateCount: Number(process.env.RERANK_CANDIDATE_COUNT) || 50,
    rerankTopK: Number(process.env.RERANK_TOP_K) || 10,
  },

  cache: {
    ttlSeconds: Number(process.env.CACHE_TTL_SECONDS) || 900,
  },

  groq: {
    apiKey: process.env.GROQ_API_KEY || "",
    baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
    chatModel: process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b",
    queryModel: process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    hydeModel: process.env.GROQ_HYDE_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    timeoutMs: Number(process.env.GROQ_TIMEOUT_MS) || 15000,
    modelStartTimeoutMs: Number(process.env.GROQ_MODEL_START_TIMEOUT_MS) || 900000,
    streamTimeoutMs: Number(process.env.GROQ_STREAM_TIMEOUT_MS) || 300000,
    enabled: process.env.GROQ_QUERY_PROCESSING_ENABLED !== "false",
  },

  optimizationLlm: {
    enabled: process.env.OPTIMIZATION_LLM_ENABLED !== "false",
    apiKey: process.env.OPTIMIZATION_LLM_API_KEY || process.env.GROQ_API_KEY || "",
    baseUrl: process.env.OPTIMIZATION_LLM_BASE_URL || process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
    queryModel: process.env.OPTIMIZATION_QUERY_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    hydeModel: process.env.OPTIMIZATION_HYDE_MODEL || process.env.GROQ_HYDE_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    rerankerModel: process.env.OPTIMIZATION_RERANKER_MODEL || process.env.GROQ_RERANKER_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    groundednessModel: process.env.OPTIMIZATION_GROUNDEDNESS_MODEL || process.env.GROQ_GROUNDEDNESS_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    timeoutMs: Number(process.env.OPTIMIZATION_LLM_TIMEOUT_MS) || 20000,
  },

  embeddings: {
    type: process.env.EMBEDDING_PROVIDER || "sentence_transformer",
    modelName: process.env.EMBEDDING_MODEL_NAME || "intfloat/e5-large-v2",
    dtype: process.env.EMBEDDING_DTYPE || "fp32",
    cacheFolder: process.env.EMBEDDING_CACHE_FOLDER || "/storage/llm/cache",
    embeddingsPath: process.env.EMBEDDINGS_PATH || "/storage/llm/temp_embeddings",
    hfToken: process.env.HF_TOKEN || process.env.HUGGINGFACE_HUB_TOKEN || "",
    queryPrefix: process.env.EMBEDDING_QUERY_PREFIX || "query: ",
    passagePrefix: process.env.EMBEDDING_PASSAGE_PREFIX || "passage: ",
    timeoutMs: Number(process.env.EMBEDDING_TIMEOUT_MS) || 300000,
    batchSize: Number(process.env.EMBEDDING_BATCH_SIZE) || 32,
    concurrency: Number(process.env.EMBEDDING_CONCURRENCY) || 1,
    indexUpsertBatchSize: Number(process.env.INDEX_UPSERT_BATCH_SIZE) || 100,
    upsertRetries: Number(process.env.INDEX_UPSERT_RETRIES) || 3,
    upsertRetryDelayMs: Number(process.env.INDEX_UPSERT_RETRY_DELAY_MS) || 1000,
  },

  confidence: {
    enabled: process.env.CONFIDENCE_SCORING_ENABLED === "true",
    thresholds: {
      retrieval: {
        minSimilarity: Number(process.env.CONFIDENCE_RETRIEVAL_MIN_SIMILARITY) || 0.5,
        topK: Number(process.env.CONFIDENCE_RETRIEVAL_TOP_K) || 6,
      },
      reranker: {
        minScore: Number(process.env.CONFIDENCE_RERANKER_MIN_SCORE) || 0.65,
        topK: Number(process.env.CONFIDENCE_RERANKER_TOP_K) || 3,
      },
      groundedness: {
        minScore: Number(process.env.CONFIDENCE_GROUNDEDNESS_MIN_SCORE) || 0.7,
        minSupportRatio: Number(process.env.CONFIDENCE_GROUNDEDNESS_MIN_SUPPORT_RATIO) || 0.8,
      },
      final: {
        minConfidence: Number(process.env.CONFIDENCE_FINAL_MIN_SCORE) || 90,
        weights: {
          retrieval: Number(process.env.CONFIDENCE_WEIGHT_RETRIEVAL) || 0.5,
          reranker: Number(process.env.CONFIDENCE_WEIGHT_RERANKER) || 0.3,
          groundedness: Number(process.env.CONFIDENCE_WEIGHT_GROUNDEDNESS) || 0.2,
        },
      },
    },
    reranker: {
      type: (process.env.RERANKER_TYPE as "heuristic" | "groq" | "remote") || "heuristic",
      model: process.env.RERANKER_MODEL || process.env.OPTIMIZATION_RERANKER_MODEL || process.env.GROQ_RERANKER_MODEL || "llama-3.1-8b-instant",
      endpoint: process.env.RERANKER_ENDPOINT,
      timeout: Number(process.env.RERANKER_TIMEOUT_MS) || 30000,
      retries: Number(process.env.RERANKER_RETRIES) || 2,
    },
    groundednessValidator: {
      model: process.env.GROUNDEDNESS_VALIDATOR_MODEL || process.env.OPTIMIZATION_GROUNDEDNESS_MODEL || process.env.GROQ_GROUNDEDNESS_MODEL || "llama-3.1-8b-instant",
      timeout: Number(process.env.GROUNDEDNESS_VALIDATOR_TIMEOUT_MS) || 60000,
    },
  },

  ocr: {
    enabled: process.env.OCR_ENABLED !== "false",
    provider: process.env.OCR_PROVIDER || "puter",
    puterJsUrl: process.env.PUTER_JS_URL || "https://js.puter.com/v2/",
    puterEndpoint: process.env.PUTER_OCR_ENDPOINT || "",
    timeoutMs: Number(process.env.OCR_TIMEOUT_MS) || 120000,
    fallbackToLocalExtraction: process.env.OCR_FALLBACK_TO_LOCAL !== "false",
  },

  evaluation: {
    passThreshold: Number(process.env.RAG_EVAL_PASS_THRESHOLD) || 0.9,
    casesPath: process.env.RAG_EVAL_CASES_PATH || "src/modules/evaluation/evaluation-cases.json",
  },

  indexing: {
    resumeOnStartup: process.env.INDEX_RESUME_ON_STARTUP === "true",
    concurrency: Number(process.env.INDEXING_JOB_CONCURRENCY) || 1,
    completedJobTtlMs: Number(process.env.INDEXING_JOB_TTL_MS) || 3600000,
  },

  cors: {
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
  },

  agents: {
    enabled: process.env.AGENTS_ENABLED === "true",
    queryAgent: {
      enabled: process.env.QUERY_AGENT_ENABLED === "true",
      complexityThreshold: Number(process.env.QUERY_AGENT_COMPLEXITY_THRESHOLD) || 0.6,
    },
    retrievalAgent: {
      enabled: process.env.RETRIEVAL_AGENT_ENABLED === "true",
      expandContextOnLowConfidence: process.env.RETRIEVAL_AGENT_EXPAND_CONTEXT === "true",
      multiHopMaxDepth: Number(process.env.RETRIEVAL_AGENT_MULTIHOP_MAX_DEPTH) || 2,
    },
    validationAgent: {
      enabled: process.env.VALIDATION_AGENT_ENABLED === "true",
      qualityThreshold: Number(process.env.VALIDATION_AGENT_QUALITY_THRESHOLD) || 0.6,
      removeInvalidChunks: process.env.VALIDATION_AGENT_REMOVE_INVALID === "true",
    },
    reflectionAgent: {
      enabled: process.env.REFLECTION_AGENT_ENABLED === "true",
      retryOnLowQuality: process.env.REFLECTION_AGENT_RETRY === "true",
      maxRetries: Number(process.env.REFLECTION_AGENT_MAX_RETRIES) || 1,
    },
    gapAgent: {
      enabled: process.env.GAP_AGENT_ENABLED === "true",
      confidenceThreshold: Number(process.env.GAP_AGENT_CONFIDENCE_THRESHOLD) || 0.6,
      maxRetries: Number(process.env.GAP_AGENT_MAX_RETRIES) || 2,
      expandContextSize: Number(process.env.GAP_AGENT_EXPAND_CONTEXT_SIZE) || 1,
    },
    verificationAgent: {
      enabled: process.env.VERIFICATION_AGENT_ENABLED === "true",
      supportRatioThreshold: Number(process.env.VERIFICATION_AGENT_SUPPORT_RATIO) || 0.7,
      removeSupportedSentencesOnly: process.env.VERIFICATION_AGENT_REMOVE_UNSUPPORTED === "true",
    },
  },
};
