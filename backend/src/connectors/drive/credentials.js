import { createPrivateKey } from "node:crypto";
import { z } from "zod";
import { badRequest } from "../../lib/errors.js";

// Other fields in the key file (token_uri, universe_domain) are ignored on
// purpose: they could point our requests at someone else's server.
const KeyFileSchema = z.object({
  type: z.literal("service_account"),
  client_email: z.email(),
  private_key: z.string().min(1),
  private_key_id: z.string().optional(),
});

/**
 * @param {string} json the key file downloaded from Google Cloud
 * @returns {{ email: string, privateKey: string, keyId?: string }}
 */
export function parseServiceAccount(json) {
  const parsed = KeyFileSchema.safeParse(readJson(json));
  if (!parsed.success || !isPrivateKey(parsed.data.private_key)) {
    throw badRequest("That isn't a service account key. Paste the whole JSON file you downloaded from Google Cloud.");
  }
  const { client_email: email, private_key: privateKey, private_key_id: keyId } = parsed.data;
  return { email, privateKey, keyId };
}

function readJson(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null; // reported as "not a service account key", without quoting it
  }
}

function isPrivateKey(pem) {
  try {
    return createPrivateKey(pem).asymmetricKeyType === "rsa";
  } catch {
    return false; // same message as any other broken key file
  }
}
