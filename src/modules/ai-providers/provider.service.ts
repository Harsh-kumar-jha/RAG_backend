import { BaseMessage } from "@langchain/core/messages";
import axios from "axios";
import { config } from "../../shared/config";

type ChatRole = "system" | "user" | "assistant";
type EmbeddingDtype = "fp32" | "auto" | "fp16" | "q8" | "int8" | "uint8" | "q4" | "bnb4" | "q4f16";

const EMBEDDING_DTYPES = new Set<EmbeddingDtype>([
  "fp32",
  "auto",
  "fp16",
  "q8",
  "int8",
  "uint8",
  "q4",
  "bnb4",
  "q4f16",
]);

const toText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === "string" ? part : (part as any)?.text || "")
      .join("");
  }
  return "";
};

const toGroqRole = (message: BaseMessage): ChatRole => {
  const type = typeof (message as any)._getType === "function" ? (message as any)._getType() : "";
  if (type === "system") return "system";
  if (type === "ai") return "assistant";
  return "user";
};

const toGroqMessages = (messages: BaseMessage[]) =>
  messages
    .map((message) => ({
      role: toGroqRole(message),
      content: toText(message.content),
    }))
    .filter((message) => message.content);

const extractOpenAiText = (payload: any): string => {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  return "";
};

export class ProviderService {
  private embeddingPipeline: Promise<any> | null = null;

  private get groqApiKey(): string {
    if (!config.groq.apiKey) {
      throw new Error("GROQ_API_KEY is required to use Groq chat models");
    }
    return config.groq.apiKey;
  }

  private get optimizationApiKey(): string {
    if (!config.optimizationLlm.apiKey) {
      throw new Error("GROQ_API_KEY or OPTIMIZATION_LLM_API_KEY is required for optimization LLM tasks");
    }
    return config.optimizationLlm.apiKey;
  }

  async *streamChat(
    model: string,
    messages: BaseMessage[],
    signal: AbortSignal
  ): AsyncGenerator<string> {
    const response = await axios.post(
      `${ config.groq.baseUrl }/chat/completions`,
      {
        model,
        messages: toGroqMessages(messages),
        stream: true,
        temperature: 0.2,
        top_p: 0.9,
        response_format: { type: "json_object" },
      },
      {
        headers: {
          Authorization: `Bearer ${ this.groqApiKey }`,
          "Content-Type": "application/json",
        },
        responseType: "stream",
        timeout: 0,
        signal,
      }
    );

    let buffer = "";

    for await (const data of response.data) {
      buffer += Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      const events = buffer.split("\n\n");
      buffer = events.pop() || "";

      for (const event of events) {
        const dataLines = event
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .filter(Boolean);

        for (const dataLine of dataLines) {
          if (dataLine === "[DONE]") return;
          const payload = JSON.parse(dataLine);
          const text = payload?.choices?.[0]?.delta?.content;
          if (typeof text === "string" && text) yield text;
        }
      }
    }
  }

  async generateJson(model: string, prompt: string, timeoutMs: number): Promise<string> {
    const response = await axios.post(
      `${ config.optimizationLlm.baseUrl }/chat/completions`,
      {
        model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      },
      {
        headers: {
          Authorization: `Bearer ${ this.optimizationApiKey }`,
          "Content-Type": "application/json",
        },
        timeout: timeoutMs,
      }
    );

    return extractOpenAiText(response.data) || "{}";
  }

  async generateGroqJson(model: string, prompt: string, timeoutMs: number): Promise<string> {
    const response = await axios.post(
      `${ config.groq.baseUrl }/chat/completions`,
      {
        model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      },
      {
        headers: {
          Authorization: `Bearer ${ this.groqApiKey }`,
          "Content-Type": "application/json",
        },
        timeout: timeoutMs,
      }
    );

    return extractOpenAiText(response.data) || "{}";
  }

  async embedTexts(
    texts: string[],
    timeoutMs: number
  ): Promise<number[][]> {
    const extractor = await this.getEmbeddingPipeline();
    const output = await this.withTimeout(
      extractor(texts, { pooling: "mean", normalize: true }),
      timeoutMs,
      `Hugging Face embedding request timed out after ${ timeoutMs }ms`
    );

    const tensorOutput = output as { tolist?: () => unknown };
    const vectors = typeof tensorOutput?.tolist === "function" ? tensorOutput.tolist() : output;
    if (!Array.isArray(vectors)) return [];

    if (texts.length === 1 && typeof vectors[0] === "number") {
      return [vectors.map(Number)];
    }

    if (texts.length === 1 && Array.isArray(vectors[0]) && typeof vectors[0][0] === "number") {
      return [vectors[0].map(Number)];
    }

    return vectors.map((vector: unknown) => Array.isArray(vector) ? vector.map(Number) : []);
  }

  async warmEmbeddingModel(): Promise<void> {
    await this.getEmbeddingPipeline();
  }

  private async getEmbeddingPipeline(): Promise<any> {
    if (!this.embeddingPipeline) {
      this.embeddingPipeline = (async () => {
        const transformers = await import("@huggingface/transformers");
        transformers.env.cacheDir = config.embeddings.cacheFolder;
        transformers.env.allowRemoteModels = true;
        transformers.env.allowLocalModels = true;
        if (config.embeddings.hfToken) {
          process.env.HF_TOKEN = config.embeddings.hfToken;
          process.env.HF_ACCESS_TOKEN = config.embeddings.hfToken;
          (transformers.env as any).HF_TOKEN = config.embeddings.hfToken;
          (transformers.env as any).HUGGINGFACE_HUB_TOKEN = config.embeddings.hfToken;
        }

        return transformers.pipeline(
          "feature-extraction",
          config.embeddings.modelName,
          { dtype: this.getEmbeddingDtype() }
        );
      })();
    }

    return this.embeddingPipeline;
  }

  private getEmbeddingDtype(): EmbeddingDtype {
    if (EMBEDDING_DTYPES.has(config.embeddings.dtype as EmbeddingDtype)) {
      return config.embeddings.dtype as EmbeddingDtype;
    }

    throw new Error(
      `Invalid EMBEDDING_DTYPE="${ config.embeddings.dtype }". ` +
      `Use one of: ${ Array.from(EMBEDDING_DTYPES).join(", ") }`
    );
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timeout: NodeJS.Timeout | undefined;

    try {
      return await Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}

export const providerService = new ProviderService();
