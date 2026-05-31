import { Request, Response, NextFunction } from "express";
import { chatService } from "./chat.service";
import { logger } from "../../shared/config";

export class ChatController {
  // ─── POST /chat/sessions — create new session ─────────────────────────────

  async createSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { filters } = req.body;
      const session = await chatService.createSession(filters);
      res.status(201).json({ status: true, data: session });
    } catch (error: any) {
      next(error);
    }
  }

  // ─── GET /chat/sessions — list sessions ───────────────────────────────────

  async getSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { page, limit } = req.query;
      const data = await chatService.getSessions(
        Number(page as string || 1),
        Number(limit as string || 20)
      );
      res.json({ status: true, data });
    } catch (error: any) {
      next(error);
    }
  }

  async getSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const session = await chatService.getSession(req.params.id as string);
      if (!session) {
        res.status(404).json({ status: false, message: "Session not found" });
        return;
      }

      res.json({ status: true, data: session });
    } catch (error: any) {
      next(error);
    }
  }

  // ─── GET /chat/sessions/:id/messages — get messages ──────────────────────

  async getMessages(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { page, limit } = req.query;
      const data = await chatService.getSessionMessages(
        req.params.id as string,
        Number(page as string || 1),
        Number(limit as string || 50)
      );
      res.json({ status: true, data });
    } catch (error: any) {
      next(error);
    }
  }

  // ─── DELETE /chat/sessions/:id — delete session ───────────────────────────

  async deleteSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await chatService.deleteSession(req.params.id as string);
      res.json({ status: true, message: "Session deleted" });
    } catch (error: any) {
      next(error);
    }
  }

  // ─── POST /chat/sessions/:id/stream — SSE streaming advisory ─────────────

  async streamAdvisory(req: Request, res: Response): Promise<void> {
    const { query, filters } = req.body;
    const sessionId = req.params.id as string;

    if (!query || typeof query !== "string" || !query.trim()) {
      res.status(400).json({ status: false, message: "query is required" });
      return;
    }

    const session = await chatService.getSession(sessionId);
    if (!session) {
      res.status(404).json({ status: false, message: "Session not found" });
      return;
    }

    // Set SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const abortController = new AbortController();

    // Handle client disconnect
    let closed = false;
    req.on("aborted", () => {
      logger.info(`SSE request aborted for session ${ sessionId }, aborting chat stream`);
      closed = true;
      abortController.abort();
    });

    res.on("close", () => {
      closed = true;
      if (!res.writableEnded && !abortController.signal.aborted) {
        logger.info(`SSE connection closed for session ${ sessionId }, aborting chat stream`);
        abortController.abort();
      }
    });

    try {
      await chatService.streamAdvisory(
        res,
        query.trim(),
        sessionId,
        filters || {},
        abortController.signal
      );
    } catch (error: any) {
      logger.error("Stream advisory failed:", error.message);
      // Only write if response is still writable (service may have already closed it)
      if (!closed && !res.writableEnded && !res.destroyed) {
        res.write(`event: error\ndata: ${ JSON.stringify({ message: "Internal error" }) }\n\n`);
        res.end();
      }
    }
  }
}

export const chatController = new ChatController();
