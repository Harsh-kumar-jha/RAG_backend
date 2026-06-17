import { config } from "../../shared/config";
import { groqQueryService } from "./groq-query.service";

export class HyDEService {
  async generate(query: string): Promise<string | null> {
    const content = await groqQueryService.complete(
      [
        {
          role: "system",
          content:
            "Generate a hypothetical document passage that could contain the answer to the user's query. Be factual in style and retrieval-oriented. Do not mention that it is hypothetical. Do not answer beyond what a source passage might contain.",
        },
        {
          role: "user",
          content: query,
        },
      ],
      config.optimizationLlm.hydeModel
    );

    if (!content) return null;
    return content.length > 2500 ? content.slice(0, 2500) : content;
  }
}

export const hydeService = new HyDEService();
