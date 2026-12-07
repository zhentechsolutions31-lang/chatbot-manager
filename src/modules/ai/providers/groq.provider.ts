import { OpenAICompatibleProvider } from "@/modules/ai/providers/openai-compatible.provider";

export class GroqProvider extends OpenAICompatibleProvider {
  constructor(options: { apiKey?: string; defaultModel?: string } = {}) {
    super({
      id: "groq",
      displayName: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: options.apiKey,
      apiKeyEnv: "GROQ_API_KEY",
      defaultModel:
        options.defaultModel || process.env.GROQ_MODEL || "llama-3.1-8b-instant",
    });
  }
}
