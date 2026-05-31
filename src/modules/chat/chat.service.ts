import { Response } from "express";
import { chatMemoryService } from "../chat-memory";
import { streamingAdvisoryService } from "../advisory-rag";

export class ChatService {
  async streamAdvisory(
    res: Response,
    query: string,
    sessionId: string,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] },
    signal?: AbortSignal
  ): Promise<void> {
    return streamingAdvisoryService.streamAdvisory(res, query, sessionId, filters, signal);
  }

  async createSession(filters?: { documentTypes?: string[]; tags?: string[] }) {
    return chatMemoryService.createSession(filters);
  }

  async getSession(sessionId: string) {
    return chatMemoryService.getSession(sessionId);
  }

  async getSessions(page = 1, limit = 20) {
    return chatMemoryService.getSessions(page, limit);
  }

  async getSessionMessages(sessionId: string, page = 1, limit = 50) {
    return chatMemoryService.getSessionMessages(sessionId, page, limit);
  }

  async deleteSession(sessionId: string): Promise<void> {
    return chatMemoryService.deleteSession(sessionId);
  }
}

export const chatService = new ChatService();
