import { OpenAICompatibleProvider } from "@/modules/ai/providers/openai-compatible.provider";

/** xAI's Grok API, exposed under the stable id `grok`. */
export class GrokProvider extends OpenAICompatibleProvider {
  constructor(options: { apiKey?: string; defaultModel?: string } = {}) {
    super({
      id: "grok",
      displayName: "Grok (xAI)",
      baseUrl: "https://api.x.ai/v1",
      apiKey: options.apiKey,
      apiKeyEnv: "XAI_API_KEY",
      defaultModel: options.defaultModel || process.env.XAI_MODEL || "grok-2-latest",
    });
  }
}
