import type { AIChatMessage, AIChatResult, AICompletionOptions } from "@/modules/ai/ai.types";
import type { AIContext } from "@/modules/ai/ai.factory";
import {
  AIProviderError,
  isRetryableProviderError,
} from "@/modules/ai/providers/errors";

export type ChatOutcome = AIChatResult & {
  attempts: number;
  usedFallback: boolean;
  errors: Array<{ providerId: string; code: string; message: string }>;
};

function describe(error: unknown) {
  if (error instanceof AIProviderError) {
    return {
      providerId: error.providerId,
      code: error.code,
      message: error.message,
    };
  }
  return {
    providerId: "unknown",
    code: "UNAVAILABLE",
    message: error instanceof Error ? error.message : "Provider call failed",
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Primary call with one retry for retryable failures, then the configured
 * fallback. Rate limits skip the retry and go straight to the fallback.
 */
export async function chatWithFallback(
  context: AIContext,
  messages: AIChatMessage[],
  options: AICompletionOptions = {},
  override?: { provider: NonNullable<AIContext["primary"]> },
): Promise<ChatOutcome> {
  const primary = override?.provider ?? context.primary;
  if (!primary) {
    throw new AIProviderError(
      "none",
      "NOT_CONFIGURED",
      "No AI provider is configured for this business",
      false,
    );
  }

  const errors: ChatOutcome["errors"] = [];

  const call = async (entry: NonNullable<AIContext["primary"]>) =>
    entry.client.chat(messages, options);

  try {
    const result = await call(primary);
    return { ...result, attempts: 1, usedFallback: false, errors };
  } catch (error) {
    errors.push(describe(error));

    const rateLimited =
      error instanceof AIProviderError && error.code === "RATE_LIMITED";
    if (isRetryableProviderError(error) && !rateLimited) {
      await sleep(800);
      try {
        const result = await call(primary);
        return { ...result, attempts: 2, usedFallback: false, errors };
      } catch (retryError) {
        errors.push(describe(retryError));
      }
    }

    if (context.fallback) {
      try {
        const result = await call(context.fallback);
        return {
          ...result,
          usedFallback: true,
          attempts: errors.length + 1,
          errors,
        };
      } catch (fallbackError) {
        errors.push(describe(fallbackError));
      }
    }

    throw new AIProviderError(
      primary.key,
      error instanceof AIProviderError ? error.code : "UNAVAILABLE",
      errors.map((item) => `${item.providerId}: ${item.message}`).join("; ") ||
        "All AI providers failed",
      false,
    );
  }
}
