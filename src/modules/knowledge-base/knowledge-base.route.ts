import { Router, Request, Response, NextFunction } from "express";
import { DocumentModel } from "../documents/document.model";
import { getCollectionStats, getQdrantHealth, getQdrantMetrics } from "../../shared/utils";
import { ragEvaluationService } from "../evaluation";

// ─── Service ───────────────────────────────────────────────────────────────────

class KnowledgeBaseService {
  async getStatus() {
    const [collectionInfo, docStats] = await Promise.all([
      getCollectionStats().catch(() => null),
      DocumentModel.aggregate([
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            totalChunks: { $sum: "$totalChunks" },
            indexedChunks: { $sum: "$indexedChunks" },
          },
        },
      ]),
    ]);

    const indexed = docStats.find((s) => s._id === "indexed") ?? { count: 0, totalChunks: 0 };
    const processingCount = docStats
      .filter((s) => ["processing", "extracting", "chunking", "embedding"].includes(s._id))
      .reduce((sum, item) => sum + item.count, 0);
    const failed = docStats.find((s) => s._id === "failed") ?? { count: 0 };
    const uploaded = docStats.find((s) => s._id === "uploaded") ?? { count: 0 };

    return {
      vectorStore: {
        status: collectionInfo ? "connected" : "disconnected",
        vectorCount: (collectionInfo as any)?.vectors_count ?? 0,
        indexedSegments: (collectionInfo as any)?.segments_count ?? 0,
        diskUsageMb:
          collectionInfo
            ? Math.round(((collectionInfo as any)?.payload_schema_estimated_bytes ?? 0) / 1024 / 1024)
            : 0,
      },
      documents: {
        indexed: indexed.count,
        processing: processingCount,
        failed: failed.count,
        pending: uploaded.count,
        totalChunks: indexed.totalChunks,
      },
    };
  }

  async getProcessingQueue() {
    return DocumentModel.find({ status: { $in: ["processing", "uploaded"] } })
      .select("name documentType status totalChunks indexedChunks uploadedAt errorMessage")
      .sort({ uploadedAt: -1 })
      .lean();
  }

  async getFailedDocuments() {
    return DocumentModel.find({ status: "failed" })
      .select("name documentType errorMessage uploadedAt")
      .sort({ uploadedAt: -1 })
      .lean();
  }
}

const kbService = new KnowledgeBaseService();

// ─── Controller + Routes inline (small enough) ────────────────────────────────

const router: Router = Router();

router.get("/status", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await kbService.getStatus();
    res.json({ status: true, data });
  } catch (e) {
    next(e);
  }
});

router.get("/queue", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await kbService.getProcessingQueue();
    res.json({ status: true, data });
  } catch (e) {
    next(e);
  }
});

router.get("/failed", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await kbService.getFailedDocuments();
    res.json({ status: true, data });
  } catch (e) {
    next(e);
  }
});

router.get("/qdrant/health", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await getQdrantHealth();
    res.status(data.ok ? 200 : 503).json({ status: data.ok, data });
  } catch (e) {
    next(e);
  }
});

router.get("/qdrant/metrics", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ status: true, data: getQdrantMetrics() });
  } catch (e) {
    next(e);
  }
});

router.get("/evaluation", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await ragEvaluationService.runEvaluation();
    res.json({ status: true, data });
  } catch (e) {
    next(e);
  }
});

router.get("/evaluation/runs", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
    const data = await ragEvaluationService.getRecentRuns(limit);
    res.json({ status: true, data });
  } catch (e) {
    next(e);
  }
});

export default router;
