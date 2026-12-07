import { HttpError } from "@/lib/http";

/** Zod should report malformed JSON as a 400, not an unhandled 500. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}

export function readQuery(request: Request): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams.entries());
}

export function optionalBoolean(value: string | undefined) {
  if (value === undefined || value === "") {
    return undefined;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  return value;
}

export function optionalNumber(value: string | undefined) {
  if (value === undefined || value === "") {
    return undefined;
  }
  return Number(value);
}
