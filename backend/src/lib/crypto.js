import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { unavailable } from "./errors.js";

/**
 * Encrypts connector credentials with AES-256-GCM, so a leaked database does
 * not leak anyone's keys. Ported from PRism. Each value is bound to a context
 * (the source id): ciphertext copied to another record fails to decrypt.
 */
const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_INFO = "company-brain:connector-credentials";

export const MIN_SECRET_LENGTH = 32;

export class SecretBox {
  #key;

  /** @param {string} secret */
  constructor(secret) {
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`ENCRYPTION_KEY must be at least ${MIN_SECRET_LENGTH} characters.`);
    }
    this.#key = Buffer.from(hkdfSync("sha256", secret, "", HKDF_INFO, KEY_BYTES));
  }

  /** @param {string} plain @param {string} context @returns {string} */
  seal(plain, context) {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.#key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [VERSION, ...[iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url"))].join(".");
  }

  /** Null when sealed with another key or context, or altered. @returns {string | null} */
  open(sealed, context) {
    const [version, iv, tag, body] = sealed.split(".");
    if (version !== VERSION || !iv || !tag || body === undefined) return null;
    try {
      const decipher = createDecipheriv(ALGORITHM, this.#key, Buffer.from(iv, "base64url"), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      return null; // wrong key, wrong context or tampered: callers treat null as "can't decrypt"
    }
  }
}

/** The configured box, or a clear 503 when ENCRYPTION_KEY is missing. */
export function secretBoxFor(config) {
  if (!config.encryptionKey) {
    throw unavailable("Connecting a source needs ENCRYPTION_KEY to be set on the server.");
  }
  return new SecretBox(config.encryptionKey);
}
