import mongoose from "mongoose";
import { config, logger } from "./shared/config";
import { ensureCollection } from "./shared/utils";
import { documentService } from "./modules/documents";
import { ollamaModelService } from "./modules/ollama";
import app from "./app";

const formatError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.stack || error.message;
  }

  return String(error);
};

const getStartupHint = (error: unknown): string | null => {
  if (!(error instanceof Error)) {
    return null;
  }

  if (error.name === "MongooseServerSelectionError") {
    return "MongoDB is unreachable. Start it with: docker compose up -d mongodb";
  }

  if (
    error.name === "QdrantClientTimeoutError" ||
    error.message.includes("fetch failed") ||
    error.message.includes("ECONNREFUSED")
  ) {
    return "Qdrant is unreachable. Start it with: docker compose up -d qdrant";
  }

  return null;
};

const bootstrap = async () => {
  try {
    // Connect to MongoDB
    await mongoose.connect(config.mongodb.uri, {
      serverSelectionTimeoutMS: 5000,
    });
    logger.info("MongoDB connected");

    // Ensure Qdrant collection exists
    await ensureCollection();
    logger.info("Qdrant collection ready");

    // Start server
    const server = app.listen(config.port, () => {
      logger.info(`🚀 Server running on http://localhost:${ config.port }`);
      logger.info(`📝 Environment: ${ config.nodeEnv } (${ config.nodeEnv === "development" ? "VERBOSE logs enabled" : "MINIMAL logs enabled" })`);
      logger.info(`💬 Chat model: ${ config.ollama.chatModel }`);
      logger.info(`🧠 Embedding model: ${ config.ollama.embeddingModel }`);
    });

    ollamaModelService.listModels().catch((error) => {
      logger.warn(`Ollama model cache warmup skipped: ${ formatError(error) }`);
    });

    if (config.indexing.resumeOnStartup) {
      documentService.resumePendingIndexing().catch((error) => {
        logger.error(`Pending indexing recovery failed: ${ formatError(error) }`);
      });
    }

    // Graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info(`${ signal } received - shutting down gracefully`);
      server.close(async () => {
        await mongoose.disconnect();
        logger.info("MongoDB disconnected");
        process.exit(0);
      });
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  } catch (error) {
    const hint = getStartupHint(error);
    logger.error(`Bootstrap failed: ${ formatError(error) }${ hint ? `\n${ hint }` : "" }`);
    process.exit(1);
  }
};

bootstrap();
