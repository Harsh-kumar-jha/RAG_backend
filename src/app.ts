import express from "express";
import cors from "cors";
import morgan from "morgan";
import { config, logger } from "./shared/config";
import { errorMiddleware, notFoundMiddleware } from "./shared/middlewares";
import { documentRoute } from "./modules/documents";
import chatRoute from "./modules/chat/chat.route";
import knowledgeBaseRoute from "./modules/knowledge-base/knowledge-base.route";
import confidenceAnalyticsRoutes from "./modules/confidence/confidence-analytics.route";

const app: express.Application = express();

// ─── Middleware ────────────────────────────────────────────────────────────────

app.use(cors({ origin: config.cors.origin, credentials: true }));

// Custom morgan stream to use winston logger
const morganStream = {
  write: (message: string) => {
    logger.info(message.trim());
  },
};

app.use(morgan(config.nodeEnv === "development" ? "dev" : "combined", { stream: morganStream }));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Request logging middleware
app.use((req, _res, next) => {
  logger.debug(`[${ req.method }] ${ req.path }${ req.query ? ` - Query: ${ JSON.stringify(req.query) }` : "" }`);
  next();
});

// ─── Health ────────────────────────────────────────────────────────────────────

app.get("/health", (_req, res) => {
  res.json({ status: true, message: "Customs Advisory API is running", timestamp: new Date().toISOString() });
});

// ─── Routes ────────────────────────────────────────────────────────────────────

app.use("/api/documents", documentRoute);
app.use("/api/chat", chatRoute);
app.use("/api/knowledge-base", knowledgeBaseRoute);
app.use("/api/analytics/confidence", confidenceAnalyticsRoutes);

// ─── Error Handlers ────────────────────────────────────────────────────────────

app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;