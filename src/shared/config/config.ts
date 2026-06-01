import dotenv from "dotenv";
dotenv.config();

export const config = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number(process.env.PORT) || 5000,

  mongodb: {
    uri: process.env.MONGODB_URI || "mongodb://admin:admin123@127.0.0.1:27017/customs_advisory?authSource=admin",
  },

  ollama: {
    baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
    embeddingModel: process.env.OLLAMA_EMBEDDING_MODEL || "nomic-embed-text",
    chatModel: process.env.OLLAMA_CHAT_MODEL || "mistral",
    keepAlive: process.env.OLLAMA_KEEP_ALIVE || "10m",
    numCtx: Number(process.env.OLLAMA_NUM_CTX) || 4096,
    numPredict: Number(process.env.OLLAMA_NUM_PREDICT) || 600,
    modelStartTimeoutMs: Number(process.env.OLLAMA_MODEL_START_TIMEOUT_MS) || 900000,
    streamTimeoutMs: Number(process.env.OLLAMA_STREAM_TIMEOUT_MS) || 300000,
    embedTimeoutMs: Number(process.env.OLLAMA_EMBED_TIMEOUT_MS) || 300000,
    embedBatchSize: Number(process.env.OLLAMA_EMBED_BATCH_SIZE) || 32,
    embedConcurrency: Number(process.env.OLLAMA_EMBED_CONCURRENCY) || 4,
    indexUpsertBatchSize: Number(process.env.INDEX_UPSERT_BATCH_SIZE) || 200,
    autoPullModels: process.env.OLLAMA_AUTO_PULL_MODELS === "true",
    pullTimeoutMs: Number(process.env.OLLAMA_PULL_TIMEOUT_MS) || 1800000,
    modelCheckCacheMs: Number(process.env.OLLAMA_MODEL_CHECK_CACHE_MS) || 300000,
  },

  qdrant: {
    url: process.env.QDRANT_URL || "http://localhost:6333",
    collectionName: process.env.QDRANT_COLLECTION_NAME || "customs_documents",
    vectorSize: Number(process.env.QDRANT_VECTOR_SIZE) || 768,
    timeoutMs: Number(process.env.QDRANT_TIMEOUT_MS) || 30000,
  },

  upload: {
    maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB) || 50,
    uploadDir: process.env.UPLOAD_DIR || "uploads",
  },

  rag: {
    topK: Number(process.env.RAG_TOP_K) || 6,
    llmContextTopK: Number(process.env.RAG_LLM_CONTEXT_TOP_K) || 4,
    maxContextCharsPerChunk: Number(process.env.RAG_MAX_CONTEXT_CHARS_PER_CHUNK) || 400,
    historyPairs: Number(process.env.RAG_HISTORY_PAIRS) || 0,
    scoreThreshold: Number(process.env.RAG_SCORE_THRESHOLD) || 0.4,
    confidenceThreshold: Number(process.env.RAG_CONFIDENCE_THRESHOLD) || 0.72,
    chunkSize: Number(process.env.CHUNK_SIZE) || 1000,
    chunkOverlap: Number(process.env.CHUNK_OVERLAP) || 200,
  },

  retrieval: {
    vectorWeight: Number(process.env.HYBRID_VECTOR_WEIGHT) || 0.7,
    keywordWeight: Number(process.env.HYBRID_KEYWORD_WEIGHT) || 0.3,
    keywordCandidateLimit: Number(process.env.KEYWORD_CANDIDATE_LIMIT) || 2000,
    rerankCandidateCount: Number(process.env.RERANK_CANDIDATE_COUNT) || 50,
    rerankTopK: Number(process.env.RERANK_TOP_K) || 10,
  },

  cache: {
    ttlSeconds: Number(process.env.CACHE_TTL_SECONDS) || 900,
  },

  groq: {
    apiKey: process.env.GROQ_API_KEY || "",
    baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
    queryModel: process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    hydeModel: process.env.GROQ_HYDE_MODEL || process.env.GROQ_QUERY_MODEL || "llama-3.1-8b-instant",
    timeoutMs: Number(process.env.GROQ_TIMEOUT_MS) || 15000,
    enabled: process.env.GROQ_QUERY_PROCESSING_ENABLED !== "false",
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
        minConfidence: Number(process.env.CONFIDENCE_FINAL_MIN_SCORE) || 70,
        weights: {
          retrieval: Number(process.env.CONFIDENCE_WEIGHT_RETRIEVAL) || 0.5,
          reranker: Number(process.env.CONFIDENCE_WEIGHT_RERANKER) || 0.3,
          groundedness: Number(process.env.CONFIDENCE_WEIGHT_GROUNDEDNESS) || 0.2,
        },
      },
    },
    reranker: {
      type: (process.env.RERANKER_TYPE as "heuristic" | "ollama" | "remote") || "heuristic",
      model: process.env.RERANKER_MODEL || "bge-reranker",
      endpoint: process.env.RERANKER_ENDPOINT,
      timeout: Number(process.env.RERANKER_TIMEOUT_MS) || 30000,
      retries: Number(process.env.RERANKER_RETRIES) || 2,
    },
    groundednessValidator: {
      model: process.env.GROUNDEDNESS_VALIDATOR_MODEL || "mistral",
      timeout: Number(process.env.GROUNDEDNESS_VALIDATOR_TIMEOUT_MS) || 60000,
    },
  },

  evaluation: {
    passThreshold: Number(process.env.RAG_EVAL_PASS_THRESHOLD) || 0.9,
    casesPath: process.env.RAG_EVAL_CASES_PATH || "src/modules/evaluation/evaluation-cases.json",
  },

  indexing: {
    resumeOnStartup: process.env.INDEX_RESUME_ON_STARTUP === "true",
  },

  cors: {
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
  },
};
