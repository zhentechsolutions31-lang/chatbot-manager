export type AIProviderErrorCode =
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "RATE_LIMITED"
  | "BAD_RESPONSE"
  | "AUTH"
  | "NOT_CONFIGURED"
  | "UNSUPPORTED";

/** Typed provider failure so the pipeline can choose retry / fallback / degrade. */
export class AIProviderError extends Error {
  constructor(
    public readonly providerId: string,
    public readonly code: AIProviderErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "AIProviderError";
  }
}

export function isRetryableProviderError(error: unknown): boolean {
  return (
    error instanceof AIProviderError &&
    error.retryable &&
    (error.code === "TIMEOUT" ||
      error.code === "RATE_LIMITED" ||
      error.code === "UNAVAILABLE")
  );
}

export function providerErrorDetail(error: unknown) {
  if (error instanceof AIProviderError) {
    return {
      code: error.code,
      providerId: error.providerId,
      message: error.message,
      retryable: error.retryable,
      status: error.status ?? null,
    };
  }
  return {
    code: "UNAVAILABLE" as const,
    providerId: "unknown",
    message: error instanceof Error ? error.message : "Unknown provider error",
    retryable: false,
    status: null,
  };
}
