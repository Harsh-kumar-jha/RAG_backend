import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatOllama } from "@langchain/ollama";
import { config, logger } from "../../shared/config";
import { embeddingService } from "../embeddings/embedding.service";
import { AdvisoryResponse, RetrievedChunk, SourceReference } from "../chat/chat.interface";

export const ADVISORY_SYSTEM_PROMPT = `You are the final answer formatter for a private RAG system.
The backend has already converted the user's question into an embedding, searched the vector database, and placed only the matched indexed records in CONTEXT.
Use CONTEXT as the only source of truth. Do not use outside knowledge, assumptions, memory, or general customs knowledge.
If CONTEXT does not explicitly support the answer, say exactly: "The indexed documents do not contain this information." Explain what indexed evidence is missing.
Every factual statement must be traceable to a listed source. Use only sourceReferences from CONTEXT.
Return compact valid JSON only. No markdown, no prose outside JSON:
{"shortAnswer":"string","recommendedClassification":"string|null","reasoning":"string","sourceReferences":[{"documentName":"string","documentType":"string","pageNumber":number|null,"snippet":"string","relevanceScore":number}],"alternateViews":["string"],"riskFlags":["string"],"confidenceScore":number,"humanReviewRequired":boolean,"queryType":"classification|compliance|penalty|documentation|general"}`;

const tryParseJson = (content: string): AdvisoryResponse | null => {
  const candidates = [
    content,
    content
      .replace(/```(?:json)?/gi, "")
      .replace(/```/g, "")
      .replace(/,\s*([}\]])/g, "$1"),
    content
      .replace(/```(?:json)?/gi, "")
      .replace(/```/g, "")
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/}\s*{/g, "},{")
      .replace(/]\s*"/g, "],\"")
      .replace(/"\s+"/g, "\",\""),
  ];

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as AdvisoryResponse;
    } catch {
      // Try the next normalized candidate.
    }
  }

  return null;
};

export const createOllamaChat = (model: string) =>
  new ChatOllama({
    baseUrl: config.ollama.baseUrl,
    model,
    keepAlive: config.ollama.keepAlive,
    numCtx: config.ollama.numCtx,
    numPredict: config.ollama.numPredict,
    temperature: 0.2,
    topK: 40,
    topP: 0.9,
    repeatPenalty: 1.1,
  });

export class AdvisoryRagService {
  async prepareQuery(
    query: string,
    sessionId: string,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ) {
    const queryEmbedding = await embeddingService.embedQuery(query);
    if (!queryEmbedding?.length) {
      throw new Error("Failed to generate query embedding");
    }

    const rawChunks = await embeddingService.searchSimilarChunks(
      queryEmbedding,
      config.rag.topK,
      filters
    );

    const retrievedChunks: RetrievedChunk[] = rawChunks.map((chunk) => ({
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      documentType: chunk.documentType,
      content: chunk.content,
      pageNumber: chunk.pageNumber,
      sheetName: chunk.sheetName,
      rowNumber: chunk.rowNumber,
      chunkIndex: chunk.chunkIndex,
      relevanceScore: chunk.relevanceScore,
      tags: chunk.tags,
      metadata: chunk.metadata,
      vectorId: chunk.vectorId,
      chunkId: chunk.chunkId,
    }));

    const sourceReferences = this.toSourceReferences(retrievedChunks);
    const contextWindow = Math.min(
      retrievedChunks.length,
      Math.max(config.rag.llmContextTopK, Math.ceil(config.rag.topK / 2))
    );
    const context = this.buildContext(retrievedChunks.slice(0, contextWindow));
    const messages = [
      new SystemMessage(ADVISORY_SYSTEM_PROMPT),
      new HumanMessage(
        `RAG WORKFLOW ALREADY COMPLETED BY BACKEND:\n` +
        `1. User question was embedded with ${ config.ollama.embeddingModel }.\n` +
        `2. The embedding was searched against Qdrant collection "${ config.qdrant.collectionName }".\n` +
        `3. The matched indexed records are below in CONTEXT.\n\n` +
        `CONTEXT:\n${ context }\n\n` +
        `QUESTION: ${ query }\n\n` +
        `Answer only from CONTEXT. If the answer is not explicitly in CONTEXT, say the indexed documents do not contain this information. Return only JSON.`
      ),
    ];

    return {
      retrievedChunks,
      sourceReferences,
      messages,
      isFirstMessage: true,
    };
  }

  parseAdvisory(fullContent: string, sourceReferences: SourceReference[]): AdvisoryResponse {
    let cleanedContent = fullContent.trim();
    const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanedContent = jsonMatch[0];

    const parsed = tryParseJson(cleanedContent);
    if (parsed) {
      const advisory = parsed;
      advisory.sourceReferences = sourceReferences.filter((source) => source.relevanceScore >= 0.5);
      advisory.alternateViews ||= [];
      advisory.riskFlags ||= [];
      if (!sourceReferences.length) {
        advisory.shortAnswer = "The indexed documents do not contain this information.";
        advisory.reasoning = "No indexed vector records were retrieved for this question.";
        advisory.sourceReferences = [];
        advisory.confidenceScore = 0;
        advisory.humanReviewRequired = true;
        advisory.riskFlags = Array.from(new Set([...(advisory.riskFlags || []), "No indexed source support"]));
        return advisory;
      }
      advisory.confidenceScore = this.computeConfidence(advisory, sourceReferences);
      advisory.humanReviewRequired = this.requiresHumanReview(advisory, sourceReferences);
      return advisory;
    }

    logger.warn(`Failed to parse advisory JSON after normalization. Raw prefix: ${ fullContent.slice(0, 250) }`);
    return {
      shortAnswer: sourceReferences.length
        ? "Unable to format a structured advisory from the retrieved indexed documents."
        : "The indexed documents do not contain this information.",
      reasoning: sourceReferences.length
        ? "The model returned malformed JSON. The retrieved indexed sources are attached for human review."
        : "No indexed vector records were retrieved for this question.",
      sourceReferences,
      alternateViews: [],
      riskFlags: ["Parsing error - human review required"],
      confidenceScore: sourceReferences.length ? 0.25 : 0,
      humanReviewRequired: true,
      queryType: "general",
    };
  }

  private toSourceReferences(chunks: RetrievedChunk[]): SourceReference[] {
    return chunks.map((chunk) => ({
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      documentType: chunk.documentType,
      pageNumber: chunk.pageNumber,
      sheetName: chunk.sheetName,
      rowNumber: chunk.rowNumber,
      snippet: chunk.content.slice(0, 200) + (chunk.content.length > 200 ? "..." : ""),
      relevanceScore: chunk.relevanceScore,
    }));
  }

  private buildContext(chunks: RetrievedChunk[]): string {
    if (!chunks.length) {
      return "NO_MATCHES: The vector database returned no indexed records for this query.";
    }

    return chunks
      .map((chunk, index) => {
        const sourceId = `source_${ index + 1 }`;
        const loc = [
          chunk.pageNumber ? `Page ${ chunk.pageNumber }` : "",
          chunk.sheetName ? `Sheet ${ chunk.sheetName }` : "",
          chunk.rowNumber ? `Row ${ chunk.rowNumber }` : "",
        ].filter(Boolean).join(", ");
        const content = chunk.content.length > config.rag.maxContextCharsPerChunk
          ? `${ chunk.content.slice(0, config.rag.maxContextCharsPerChunk) }...`
          : chunk.content;

        return [
          `SOURCE_ID: ${ sourceId }`,
          `DOCUMENT_ID: ${ chunk.documentId }`,
          `DOCUMENT_NAME: ${ chunk.documentName }`,
          `DOCUMENT_TYPE: ${ chunk.documentType }`,
          `LOCATION: ${ loc || "Not available" }`,
          `VECTOR_SCORE: ${ chunk.relevanceScore.toFixed(3) }`,
          `EXACT_INDEXED_EXCERPT: ${ content }`,
        ].join("\n");
      })
      .join("\n\n---\n\n");
  }

  private computeConfidence(advisory: AdvisoryResponse, sources: SourceReference[]): number {
    const bestScore = Math.max(0, ...sources.map((source) => source.relevanceScore || 0));
    const sourceDiversity = new Set(sources.map((source) => source.documentId)).size;
    const sourceFactor = Math.min(sourceDiversity / 3, 1);
    const llmScore = typeof advisory.confidenceScore === "number" ? advisory.confidenceScore : 0.5;
    const riskPenalty = advisory.riskFlags?.length ? 0.08 : 0;
    const alternatePenalty = advisory.alternateViews?.length ? 0.08 : 0;
    const computed = bestScore * 0.55 + sourceFactor * 0.25 + llmScore * 0.2 - riskPenalty - alternatePenalty;

    return Math.max(0, Math.min(0.98, Number(computed.toFixed(2))));
  }

  private requiresHumanReview(advisory: AdvisoryResponse, sources: SourceReference[]): boolean {
    const highRiskQuery = ["classification", "penalty", "compliance"].includes(advisory.queryType || "");
    const unsupported = sources.length === 0 || Math.max(...sources.map((s) => s.relevanceScore || 0), 0) < config.rag.scoreThreshold;

    return Boolean(
      advisory.humanReviewRequired ||
      advisory.confidenceScore < config.rag.confidenceThreshold ||
      unsupported ||
      highRiskQuery ||
      advisory.riskFlags?.length ||
      advisory.alternateViews?.length
    );
  }
}

export const advisoryRagService = new AdvisoryRagService();
