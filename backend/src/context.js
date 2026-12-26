import { createGoogleVerifier } from "./auth/google.js";
import { driveClientFor } from "./connectors/drive/clientFor.js";
import { slackClientFor } from "./connectors/slack/clientFor.js";
import { createDb } from "./db/client.js";
import { createEmbedder } from "./embedder.js";
import { createLlm } from "./llm/gateway.js";
import { createReranker } from "./search/reranker.js";

/**
 * Build the real dependencies. See docs/ARCHITECTURE.md, "ctx".
 * @param {ReturnType<import("./config.js").loadConfig>} config
 */
export async function createContext(config) {
  const db = await createDb(config);
  const now = () => new Date();
  const base = {
    config,
    db,
    now,
    embedder: createEmbedder(),
    reranker: createReranker(),
    llm: createLlm({ config, db, now }),
    google: createGoogleVerifier(config),
  };
  const ctx = {
    ...base,
    driveClientFor: (source) => driveClientFor(ctx, source),
    slackClientFor: (source) => slackClientFor(ctx, source),
  };
  return Object.freeze(ctx);
}
