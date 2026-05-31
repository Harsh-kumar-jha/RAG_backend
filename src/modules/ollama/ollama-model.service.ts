import axios from "axios";
import { config, logger } from "../../shared/config";

const inFlightPulls = new Map<string, Promise<void>>();
let cachedModels: { models: string[]; expiresAt: number } | null = null;
let inFlightListModels: Promise<string[]> | null = null;

const modelMatches = (installedName: string, requestedName: string): boolean => {
  const installed = installedName.toLowerCase();
  const requested = requestedName.toLowerCase();
  const requestedWithLatest = requested.includes(":") ? requested : `${ requested }:latest`;

  return installed === requested || installed === requestedWithLatest;
};

export class OllamaModelService {
  private async fetchModels(): Promise<string[]> {
    const response = await axios.get(`${ config.ollama.baseUrl }/api/tags`, {
      timeout: 15000,
    });

    return ((response.data?.models || []) as Array<{ name?: string; model?: string }>)
      .map((model) => model.name || model.model)
      .filter((name): name is string => Boolean(name));
  }

  async listModels(forceRefresh = false): Promise<string[]> {
    const now = Date.now();
    if (!forceRefresh && cachedModels && cachedModels.expiresAt > now) {
      return cachedModels.models;
    }

    if (!inFlightListModels) {
      inFlightListModels = this.fetchModels()
        .then((models) => {
          cachedModels = {
            models,
            expiresAt: Date.now() + config.ollama.modelCheckCacheMs,
          };
          return models;
        })
        .finally(() => {
          inFlightListModels = null;
        });
    }

    return inFlightListModels;
  }

  async hasModel(modelName: string): Promise<boolean> {
    const models = await this.listModels();
    return models.some((installed) => modelMatches(installed, modelName));
  }

  async ensureModel(modelName: string): Promise<void> {
    if (await this.hasModel(modelName)) {
      return;
    }

    if (!config.ollama.autoPullModels) {
      throw new Error(`Ollama model "${ modelName }" is not installed. Run: ollama pull ${ modelName }`);
    }

    if (!inFlightPulls.has(modelName)) {
      inFlightPulls.set(modelName, this.pullModel(modelName).finally(() => {
        inFlightPulls.delete(modelName);
      }));
    }

    await inFlightPulls.get(modelName);
  }

  async pickAvailableModel(modelNames: string[]): Promise<string | null> {
    const installedModels = await this.listModels();

    for (const modelName of modelNames) {
      if (installedModels.some((installed) => modelMatches(installed, modelName))) {
        return modelName;
      }
    }

    return null;
  }

  private async pullModel(modelName: string): Promise<void> {
    logger.info(`Ollama model "${ modelName }" not found. Pulling model now...`);

    try {
      await axios.post(
        `${ config.ollama.baseUrl }/api/pull`,
        { name: modelName, stream: false },
        { timeout: config.ollama.pullTimeoutMs }
      );
    } catch (error: any) {
      const responseMessage = error?.response?.data?.error || error?.response?.data?.message;
      throw new Error(
        `Failed to pull Ollama model "${ modelName }"${ responseMessage ? `: ${ responseMessage }` : "" }. ` +
        `Pull it manually outside the chat request: ollama pull ${ modelName }`
      );
    }

    cachedModels = null;
    logger.info(`Ollama model "${ modelName }" pulled successfully`);
  }
}

export const ollamaModelService = new OllamaModelService();
