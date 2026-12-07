import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

import { env } from "@/lib/env";

/**
 * AES-256-GCM envelope used for dashboard-entered provider keys.
 * Stored as `{ v, iv, tag, ciphertext }`, all base64. The master key comes only
 * from `ENCRYPTION_KEY` and never leaves the server.
 */
export type EncryptedSecret = {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
};

function masterKey(): Buffer {
  if (!env.ENCRYPTION_KEY) {
    throw new Error(
      "ENCRYPTION_KEY is required to store provider API keys. Set a 32-byte base64 key.",
    );
  }

  const raw = env.ENCRYPTION_KEY.trim();
  const candidates: Buffer[] = [Buffer.from(raw, "base64")];
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    candidates.push(Buffer.from(raw, "hex"));
  }

  const exact = candidates.find((value) => value.length === 32);
  if (exact) {
    return exact;
  }

  // Accept passphrases without silently truncating them.
  return createHash("sha256").update(raw, "utf8").digest();
}

export function encryptSecret(plaintext: string): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function decryptSecret(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const value = payload as Partial<EncryptedSecret>;
  if (!value.iv || !value.tag || !value.ciphertext) {
    return null;
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      masterKey(),
      Buffer.from(value.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(value.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(value.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** Write-only UI hint, e.g. `•••• abcd`. Never returns the full value. */
export function maskSecret(secret: string | null | undefined): string | null {
  if (!secret) {
    return null;
  }
  return `•••• ${secret.slice(-4)}`;
}
