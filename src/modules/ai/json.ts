/** Tolerant extraction of a single JSON object from an LLM response. */
export function extractJsonObject(text: string): string | null {
  const trimmed = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) {
    return null;
  }
  return trimmed.slice(first, last + 1);
}

export function parseJsonObject<T>(text: string): T | null {
  const json = extractJsonObject(text);
  if (!json) {
    return null;
  }
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

/** Keep prompts bounded when conversations get long. */
export function truncate(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
