import { OpenAICompatibleProvider } from "@/modules/ai/providers/openai-compatible.provider";

export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor(options: { apiKey?: string; defaultModel?: string } = {}) {
    super({
      id: "openrouter",
      displayName: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: options.apiKey,
      apiKeyEnv: "OPENROUTER_API_KEY",
      defaultModel:
        options.defaultModel ||
        process.env.OPENROUTER_MODEL ||
        "meta-llama/llama-3.1-8b-instruct:free",
      extraHeaders: {
        "HTTP-Referer": process.env.APP_URL || process.env.NEXTAUTH_URL || "http://localhost:3000",
        "X-Title": "Chatbot Manager",
      },
    });
  }
}
