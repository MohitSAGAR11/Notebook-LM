import { secretBoxFor } from "../../lib/crypto.js";
import { unavailable } from "../../lib/errors.js";
import { createDriveClient } from "./client.js";

/**
 * The Drive client for a source: its own key if it has one, otherwise the
 * server's GOOGLE_SERVICE_ACCOUNT_JSON.
 * @param {{ config: object }} ctx
 * @param {{ id: string, credentials_sealed?: string | null }} source row of `sources`
 */
export const driveClientFor = ({ config }, source) => createDriveClient({ credentials: credentialsFor(config, source) });

function credentialsFor(config, source) {
  if (source.credentials_sealed) {
    const credentials = secretBoxFor(config).open(source.credentials_sealed, source.id);
    if (!credentials) {
      throw unavailable(
        "The saved Google key can't be read. ENCRYPTION_KEY may have changed. Remove this source and connect it again.",
      );
    }
    return credentials;
  }
  if (!config.googleServiceAccountJson) {
    throw unavailable("There is no Google key. Paste a service account key, or set GOOGLE_SERVICE_ACCOUNT_JSON on the server.");
  }
  return config.googleServiceAccountJson;
}
