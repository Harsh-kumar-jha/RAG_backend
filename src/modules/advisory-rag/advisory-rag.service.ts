import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { config, logger } from "../../shared/config";
import { AdvisoryResponse, RetrievedChunk, SourceReference } from "../chat/chat.interface";
import { HybridRetrievalResult, retrievalService } from "../retrieval";
import { rererankerService } from "../confidence/reranker.service";
import { hydeService, queryRewriteService } from "../query-processing";
import { agentsOrchestratorService } from "../agents";

export const ADVISORY_SYSTEM_PROMPT = `You are the final answer formatter for a private RAG system.
The backend has already converted the user's question into an embedding, searched the vector database, and placed only the matched indexed records in CONTEXT.
Use CONTEXT as the only source of truth. Do not use outside knowledge, assumptions, memory, or general customs knowledge.
If CONTEXT does not explicitly support the answer, say exactly: "Insufficient evidence found in uploaded documents." Explain what indexed evidence is missing.
Every factual statement must be traceable to a listed source. Use only sourceReferences from CONTEXT.
Return complete valid JSON only. No markdown, no prose outside JSON:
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

export class AdvisoryRagService {
  async prepareQuery(
    query: string,
    sessionId: string,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ) {
    const { retrieval, optimizedQuery, queryVariants, hydeDocument } = await this.correctiveRetrieve(query, filters);

    const retrievedChunks = await this.rerankRetrievedChunks(optimizedQuery, retrieval.chunks);
    retrievedChunks.forEach((chunk) => {
      chunk.retrievalDiagnostics = retrieval.diagnostics;
    });

    const sourceReferences = this.toSourceReferences(retrievedChunks);
    const retrievalConfidence = this.computeRetrievalGate(retrievedChunks, retrieval.diagnostics.retrievalConsistency);
    const shouldRefuse = retrievedChunks.length === 0;
    const contextChunks = this.selectContextChunks(retrievedChunks);
    const context = this.buildContext(contextChunks);
    const messages = [
      new SystemMessage(ADVISORY_SYSTEM_PROMPT),
      new HumanMessage(
        `RAG WORKFLOW ALREADY COMPLETED BY BACKEND:\n` +
        `1. User question was rewritten/translated for retrieval when Groq was configured.\n` +
        `2. Query variants were retrieved with hybrid BM25 + vector search against Qdrant collection "${ config.qdrant.collectionName }".\n` +
        `3. HyDE retrieval was attempted when Groq produced a hypothetical source passage.\n` +
        `4. The matched indexed records below were reranked before CONTEXT construction.\n\n` +
        `ORIGINAL_QUESTION: ${ query }\n` +
        `OPTIMIZED_RETRIEVAL_QUERY: ${ optimizedQuery }\n` +
        `QUERY_VARIANTS: ${ queryVariants.join(" | ") }\n` +
        `HYDE_DOCUMENT_USED: ${ Boolean(hydeDocument) }\n\n` +
        `CONTEXT:\n${ context }\n\n` +
        `QUESTION: ${ query }\n\n` +
        `Answer only from CONTEXT. If the answer is not explicitly in CONTEXT, say Insufficient evidence found in uploaded documents. Return only JSON.`
      ),
    ];

    return {
      retrievedChunks,
      sourceReferences,
      messages,
      isFirstMessage: true,
      shouldRefuse,
      retrievalConfidence,
      retrievalDiagnostics: retrieval.diagnostics,
      optimizedQuery,
      queryVariants,
      hydeDocument,
    };
  }

  private async correctiveRetrieve(
    query: string,
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<{
    retrieval: HybridRetrievalResult;
    optimizedQuery: string;
    queryVariants: string[];
    hydeDocument: string | null;
  }> {
    const rewrite = await queryRewriteService.rewrite(query);
    const optimizedQuery = rewrite.translatedQuery || rewrite.rewrittenQuery || query;
    const expandedQuery = [optimizedQuery, ...rewrite.expandedTerms].join(" ").trim();
    const hydeDocument = await hydeService.generate(optimizedQuery);
    const queryVariants = Array.from(new Set([
      query,
      rewrite.rewrittenQuery,
      rewrite.translatedQuery,
      expandedQuery,
      hydeDocument || undefined,
    ].filter((variant): variant is string => Boolean(variant?.trim()))));

    const retrievals = await Promise.all(
      queryVariants.map((variant) =>
        retrievalService.hybridSearch(variant, config.retrieval.rerankCandidateCount, filters)
      )
    );

    const mergedChunks = this.mergeRetrievalChunks(retrievals.flatMap((result) => result.chunks));
    const retrievalConsistency = Math.round(
      retrievals.reduce((sum, result) => sum + result.diagnostics.retrievalConsistency, 0) / Math.max(retrievals.length, 1)
    );

    return {
      retrieval: {
        chunks: mergedChunks.slice(0, config.retrieval.rerankCandidateCount),
        diagnostics: {
          vectorCandidates: retrievals.reduce((sum, result) => sum + result.diagnostics.vectorCandidates, 0),
          keywordCandidates: retrievals.reduce((sum, result) => sum + result.diagnostics.keywordCandidates, 0),
          fusedCandidates: mergedChunks.length,
          retrievalConsistency,
          cacheHit: retrievals.every((result) => result.diagnostics.cacheHit),
          queryVariants,
          rewrittenQuery: optimizedQuery,
          hydeUsed: Boolean(hydeDocument),
          correctivePasses: retrievals.length,
        },
      },
      optimizedQuery,
      queryVariants,
      hydeDocument,
    };
  }

  private mergeRetrievalChunks(chunks: RetrievedChunk[]): RetrievedChunk[] {
    const byChunk = new Map<string, RetrievedChunk>();

    for (const chunk of chunks) {
      const key = chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`;
      const existing = byChunk.get(key);
      if (!existing || chunk.relevanceScore > existing.relevanceScore) {
        byChunk.set(key, chunk);
      }
    }

    return Array.from(byChunk.values()).sort((a, b) => b.relevanceScore - a.relevanceScore);
  }

  private selectContextChunks(chunks: RetrievedChunk[]): RetrievedChunk[] {
    const selected: RetrievedChunk[] = [];
    let usedChars = 0;
    const maxChunks = Math.max(config.rag.llmContextTopK, config.retrieval.rerankTopK);

    for (const chunk of chunks) {
      if (selected.length >= maxChunks) break;

      const chunkChars = Math.min(chunk.content.length, config.rag.maxContextCharsPerChunk);
      if (selected.length > 0 && usedChars + chunkChars > config.rag.maxContextChars) {
        break;
      }

      selected.push(chunk);
      usedChars += chunkChars;
    }

    return selected.length ? selected : chunks.slice(0, 1);
  }

  parseAdvisory(fullContent: string, sourceReferences: SourceReference[]): AdvisoryResponse {
    let cleanedContent = fullContent.trim();
    const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanedContent = jsonMatch[0];

    const parsed = tryParseJson(cleanedContent);
    if (parsed) {
      const advisory = parsed;
      advisory.sourceReferences = sourceReferences;
      advisory.alternateViews ||= [];
      advisory.riskFlags ||= [];
      if (!sourceReferences.length) {
        advisory.shortAnswer = "Insufficient evidence found in uploaded documents.";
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
        : "Insufficient evidence found in uploaded documents.",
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
      chunkId: chunk.chunkId,
      version: chunk.version,
      uploadedAt: chunk.uploadedAt,
      documentDate: chunk.documentDate,
      trustScore: chunk.trustScore,
      freshnessScore: this.computeFreshnessScore(chunk.documentDate || chunk.uploadedAt),
      sourceConfidence: this.computeSourceConfidence(chunk),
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
          `CHUNK_ID: ${ chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }` }`,
          `VERSION: ${ chunk.version || 1 }`,
          `LOCATION: ${ loc || "Not available" }`,
          `UPLOADED_AT: ${ chunk.uploadedAt || "Not available" }`,
          `DOCUMENT_DATE: ${ chunk.documentDate || "Not available" }`,
          `SOURCE_CONFIDENCE: ${ this.computeSourceConfidence(chunk).toFixed(2) }`,
          `VECTOR_SCORE: ${ chunk.relevanceScore.toFixed(3) }`,
          `EXACT_INDEXED_EXCERPT: ${ content }`,
        ].join("\n");
      })
      .join("\n\n---\n\n");
  }

  private computeConfidence(advisory: AdvisoryResponse, sources: SourceReference[]): number {
    // Don't compute confidence here - let the orchestrator handle it with proper scoring
    // Just return a placeholder that indicates this needs proper scoring
    // The orchestrator will override this with the correct value anyway

    const bestScore = Math.max(0, ...sources.map((source) => source.relevanceScore || 0));

    // Simple heuristic: if we have good sources, assume medium-high confidence
    // This will be overridden by the orchestrator
    if (bestScore < 0.4) return 0.3; // Low quality sources
    if (bestScore < 0.6) return 0.5; // Medium sources
    return 0.7; // Good sources (will be enhanced by orchestrator)
  }

  private async rerankRetrievedChunks(query: string, chunks: RetrievedChunk[]): Promise<RetrievedChunk[]> {
    if (!chunks.length) return [];

    const byChunkId = new Map(chunks.map((chunk) => [chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`, chunk]));
    const reranked = await rererankerService.rerank({
      query,
      chunks: chunks.map((chunk) => ({
        content: chunk.content,
        metadata: {
          documentId: chunk.documentId,
          chunkId: chunk.chunkId || `${ chunk.documentId }:${ chunk.chunkIndex }`,
          vectorId: chunk.vectorId || "",
          originalScore: chunk.relevanceScore,
          chunkIndex: chunk.chunkIndex,
        },
      })),
      topK: config.retrieval.rerankTopK,
    });

    const rerankedChunks: RetrievedChunk[] = [];

    for (const ranked of reranked.rankedChunks) {
      const original = byChunkId.get(ranked.metadata.chunkId);
      if (!original) continue;

      rerankedChunks.push({
        ...original,
        relevanceScore: ranked.rerankerScore / 100,
        metadata: {
          ...original.metadata,
          originalRetrievalScore: ranked.metadata.originalScore,
          rerankerScore: ranked.rerankerScore,
          rerankPosition: ranked.rank,
        },
      });
    }

    return rerankedChunks;
  }

  private computeRetrievalGate(chunks: RetrievedChunk[], retrievalConsistency: number): number {
    if (!chunks.length) return 0;

    const averageRetrieval = chunks.reduce((sum, chunk) => sum + Math.min(1, chunk.relevanceScore || 0), 0) / chunks.length;
    const averageSource = chunks.reduce((sum, chunk) => sum + this.computeSourceConfidence(chunk), 0) / chunks.length;
    return Math.round((averageRetrieval * 0.55 + averageSource * 0.3 + (retrievalConsistency / 100) * 0.15) * 100);
  }

  private computeSourceConfidence(chunk: RetrievedChunk): number {
    const trustScore = typeof chunk.trustScore === "number" ? chunk.trustScore : 0.8;
    const freshnessScore = this.computeFreshnessScore(chunk.documentDate || chunk.uploadedAt);
    const retrievalScore = Math.min(1, chunk.relevanceScore || 0);

    return Math.max(0, Math.min(1, trustScore * 0.4 + freshnessScore * 0.25 + retrievalScore * 0.35));
  }

  private computeFreshnessScore(dateValue?: string): number {
    if (!dateValue) return 0.5;

    const timestamp = new Date(dateValue).getTime();
    if (Number.isNaN(timestamp)) return 0.5;

    const ageDays = Math.max(0, (Date.now() - timestamp) / 86400000);
    if (ageDays <= 365) return 1;
    if (ageDays >= 3650) return 0.35;
    return Number((1 - ((ageDays - 365) / 3285) * 0.65).toFixed(2));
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

  /**
   * Apply agentic enhancements to advisory response
   * Runs agents orchestrator pipeline for quality improvement
   */
  async applyAgenticEnhancements(
    query: string,
    retrievedChunks: RetrievedChunk[],
    advisory: AdvisoryResponse,
    messages: any[],
    filters?: { documentTypes?: string[]; tags?: string[]; documentIds?: string[] }
  ): Promise<AdvisoryResponse> {
    if (!config.agents.enabled) {
      return advisory;
    }

    try {
      logger.debug(`Applying agentic enhancements to advisory response`);

      const result = await agentsOrchestratorService.orchestrate(
        query,
        { chunks: retrievedChunks, diagnostics: {} },
        advisory,
        messages,
        filters
      );

      // Update advisory with enhanced confidence if available
      if (result.enhancedConfidence) {
        advisory.confidenceScore = result.enhancedConfidence.finalScore;
      }

      // Update with modified answer if verification changed it
      if (result.verificationResult?.modifiedAnswer) {
        advisory = result.verificationResult.modifiedAnswer;
      }

      logger.debug(
        `Agentic enhancements applied: confidence=${ advisory.confidenceScore.toFixed(1) }, ` +
        `agentLatency=${ result.totalAgentLatencyMs }ms`
      );

      return advisory;
    } catch (error) {
      logger.warn(
        `Agentic enhancement failed: ${ error instanceof Error ? error.message : String(error) }. ` +
        `Returning unadjusted advisory.`
      );
      return advisory;
    }
  }
}

export const advisoryRagService = new AdvisoryRagService();
