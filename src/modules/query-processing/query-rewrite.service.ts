import { config } from "../../shared/config";
import { groqQueryService } from "./groq-query.service";

export interface QueryRewriteResult {
  originalQuery: string;
  rewrittenQuery: string;
  translatedQuery?: string;
  expandedTerms: string[];
  usedGroq: boolean;
}

const parseJsonObject = (content: string): any | null => {
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
};

export class QueryRewriteService {
  async rewrite(query: string): Promise<QueryRewriteResult> {
    const content = await groqQueryService.complete(
      [
        {
          role: "system",
          content:
            "You are a search query optimization engine for a document-only RAG system. Fix typos, normalize grammar, expand abbreviations, translate non-English text to English when useful, and add only retrieval-oriented context implied by the query. Never answer the user. Never add facts. Return only compact JSON.",
        },
        {
          role: "user",
          content:
            `Original query: ${ query }\n\n` +
            `Return JSON with this schema: {"rewrittenQuery":"string","translatedQuery":"string|null","expandedTerms":["string"]}`,
        },
      ],
      config.optimizationLlm.queryModel
    );

    if (!content) {
      return {
        originalQuery: query,
        rewrittenQuery: query,
        expandedTerms: [],
        usedGroq: false,
      };
    }

    const parsed = parseJsonObject(content);
    const rewrittenQuery = typeof parsed?.rewrittenQuery === "string" && parsed.rewrittenQuery.trim()
      ? parsed.rewrittenQuery.trim()
      : query;
    const translatedQuery = typeof parsed?.translatedQuery === "string" && parsed.translatedQuery.trim()
      ? parsed.translatedQuery.trim()
      : undefined;
    const expandedTerms = Array.isArray(parsed?.expandedTerms)
      ? parsed.expandedTerms.filter((term: unknown): term is string => typeof term === "string" && Boolean(term.trim()))
      : [];

    return {
      originalQuery: query,
      rewrittenQuery,
      translatedQuery,
      expandedTerms,
      usedGroq: true,
    };
  }
}

export const queryRewriteService = new QueryRewriteService();
