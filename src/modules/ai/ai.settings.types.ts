import type { AIProviderType, AIResponseMode } from "@prisma/client";

/** Wire shape shared by the AI settings page and its client form. */
export type AIProviderView = {
  id: string;
  type: AIProviderType;
  name: string;
  baseUrl: string | null;
  isActive: boolean;
  model: string;
  supportsEmbeddings: boolean;
  hasApiKey: boolean;
  keyHint: string | null;
  envKey: string | null;
};

export type AIConfigView = {
  providerId: string;
  fallbackProviderId: string | null;
  embeddingProviderId: string | null;
  isEnabled: boolean;
  responseMode: AIResponseMode;
  chatModel: string;
  embeddingModel: string;
  systemPrompt: string | null;
  personality: string | null;
  temperature: number;
  maxTokens: number;
  historyLimit: number;
  topKChunks: number;
  minSimilarity: number;
  autoHandoverOnLowConfidence: boolean;
  handoverConfidenceThreshold: number;
  providerModels: Record<string, string>;
};

export type AISettingsView = {
  config: AIConfigView;
  providers: AIProviderView[];
};
