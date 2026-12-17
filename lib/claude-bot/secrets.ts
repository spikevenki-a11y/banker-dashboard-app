// Encryption of the Anthropic API key when an administrator saves it from the settings
// screen. AES-256-GCM; the key is derived from CLAUDE_BOT_SECRET, which lives only in the
// server environment, so a database dump alone does not reveal the API key.
// Pure (node:crypto only) so it can be unit-tested.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto"

const VERSION = "v1"
const MIN_SECRET_LENGTH = 32

export function secretAvailable(secret: string | undefined = process.env.CLAUDE_BOT_SECRET): boolean {
  return typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH
}

function deriveKey(secret: string, salt: Buffer): Buffer {
  return scryptSync(secret, salt, 32)
}

export function encryptSecret(plain: string, secret: string | undefined = process.env.CLAUDE_BOT_SECRET): string {
  if (!secretAvailable(secret)) {
    throw new Error(`CLAUDE_BOT_SECRET must be set (at least ${MIN_SECRET_LENGTH} characters) to store an API key`)
  }
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret!, salt), iv)
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, salt, iv, tag, body].map((p) => (typeof p === "string" ? p : p.toString("base64"))).join(":")
}

/** The stored key, or null when it cannot be decrypted (wrong or missing CLAUDE_BOT_SECRET, tampered value). */
export function decryptSecret(stored: string, secret: string | undefined = process.env.CLAUDE_BOT_SECRET): string | null {
  if (!secretAvailable(secret)) return null
  const parts = stored.split(":")
  if (parts.length !== 5 || parts[0] !== VERSION) return null
  try {
    const [salt, iv, tag, body] = parts.slice(1).map((p) => Buffer.from(p, "base64"))
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret!, salt), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

/** A plausible Anthropic API key: printable, no spaces, a sane length. Checked before storing. */
export function looksLikeApiKey(key: string): boolean {
  return /^[A-Za-z0-9_\-]{20,300}$/.test(key)
}
