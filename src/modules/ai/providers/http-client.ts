import { AIProviderError, type AIProviderErrorCode } from "./errors";

const DEFAULT_CLOUD_TIMEOUT_MS = 30_000;

export async function fetchWithTimeout(
  providerId: string,
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_CLOUD_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", abort, { once: true });
    }
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      if (externalSignal?.aborted) {
        throw new AIProviderError(
          providerId,
          "TIMEOUT",
          "Provider request was cancelled",
          false,
        );
      }
      throw new AIProviderError(
        providerId,
        "TIMEOUT",
        `Provider did not respond within ${timeoutMs}ms`,
        true,
      );
    }
    throw new AIProviderError(
      providerId,
      "UNAVAILABLE",
      error instanceof Error ? error.message : "Provider request failed",
      true,
    );
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abort);
  }
}

export function mapHttpStatus(
  providerId: string,
  status: number,
  detail: string,
): AIProviderError {
  const safeDetail = detail.slice(0, 500);
  if (status === 429) {
    return new AIProviderError(
      providerId,
      "RATE_LIMITED",
      safeDetail || "Provider rate limit reached",
      true,
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new AIProviderError(
      providerId,
      "AUTH",
      safeDetail || "Provider rejected the API key",
      false,
      status,
    );
  }
  if (status >= 500) {
    return new AIProviderError(
      providerId,
      "UNAVAILABLE",
      safeDetail || "Provider is temporarily unavailable",
      true,
      status,
    );
  }
  return new AIProviderError(
    providerId,
    "BAD_RESPONSE",
    safeDetail || `Provider returned HTTP ${status}`,
    false,
    status,
  );
}

export async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) {
      return "";
    }
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === "string") {
        return parsed.error;
      }
      return parsed.error?.message ?? parsed.message ?? text.slice(0, 500);
    } catch {
      return text.slice(0, 500);
    }
  } catch {
    return "";
  }
}

export function errorCodeFromUnknown(
  providerId: string,
  error: unknown,
  fallback: AIProviderErrorCode = "BAD_RESPONSE",
): AIProviderError {
  if (error instanceof AIProviderError) {
    return error;
  }
  return new AIProviderError(
    providerId,
    fallback,
    error instanceof Error ? error.message : "Provider returned an invalid response",
    false,
  );
}
