import mongoose from "mongoose";
import { ChatMessageModel, ChatSessionModel } from "../chat/chat.model";
import { AdvisoryResponse } from "../chat/chat.interface";

export class ChatMemoryService {
  async createSession(filters?: { documentTypes?: string[]; tags?: string[] }) {
    return ChatSessionModel.create({
      title: "New Advisory Session",
      filters: filters || {},
    });
  }

  async getSession(sessionId: string) {
    return ChatSessionModel.findById(sessionId).lean();
  }

  async getSessions(page = 1, limit = 20) {
    const [sessions, total] = await Promise.all([
      ChatSessionModel.find()
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ChatSessionModel.countDocuments(),
    ]);

    return { sessions, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
  }

  async getSessionMessages(sessionId: string, page = 1, limit = 50) {
    const sessionObjectId = new mongoose.Types.ObjectId(sessionId);
    const [messages, total] = await Promise.all([
      ChatMessageModel.find({ sessionId: sessionObjectId })
        .sort({ createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ChatMessageModel.countDocuments({ sessionId: sessionObjectId }),
    ]);

    return { messages, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
  }

  async getRecentHistory(sessionId: string, pairs: number): Promise<Array<{ role: "user" | "assistant"; content: string }>> {
    const messages = await ChatMessageModel.find({
      sessionId: new mongoose.Types.ObjectId(sessionId),
    })
      .sort({ createdAt: -1 })
      .limit(pairs * 2)
      .lean();

    return messages.reverse().map((message) => ({
      role: message.role as "user" | "assistant",
      content: message.content,
    }));
  }

  async setInitialTitleFromQuery(sessionId: string, query: string) {
    const title = query.trim().slice(0, 100) || "New Advisory Session";

    return ChatSessionModel.findOneAndUpdate(
      {
        _id: new mongoose.Types.ObjectId(sessionId),
        title: "New Advisory Session",
        messageCount: 0,
      },
      {
        $set: {
          title,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    ).lean();
  }

  async persistTurn(args: {
    sessionId: string;
    query: string;
    advisory: AdvisoryResponse;
    retrievedChunks: Array<{ vectorId: string; chunkId: string; documentId: string; chunkIndex: number }>;
    isFirstMessage: boolean;
  }) {
    const sessionObjectId = new mongoose.Types.ObjectId(args.sessionId);

    await ChatMessageModel.create({
      sessionId: sessionObjectId,
      role: "user",
      content: args.query,
    });

    await ChatMessageModel.create({
      sessionId: sessionObjectId,
      role: "assistant",
      content: args.advisory.shortAnswer,
      advisory: args.advisory,
      retrievedChunks: args.retrievedChunks,
    });

    const updateData: any = {
      $inc: { messageCount: 2 },
      $set: { updatedAt: new Date() },
    };

    return ChatSessionModel.findByIdAndUpdate(args.sessionId, updateData, { returnDocument: "after" }).lean();
  }

  async deleteSession(sessionId: string): Promise<void> {
    await Promise.all([
      ChatSessionModel.findByIdAndDelete(sessionId),
      ChatMessageModel.deleteMany({ sessionId: new mongoose.Types.ObjectId(sessionId) }),
    ]);
  }
}

export const chatMemoryService = new ChatMemoryService();
