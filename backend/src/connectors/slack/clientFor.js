import { secretBoxFor } from "../../lib/crypto.js";
import { unavailable } from "../../lib/errors.js";
import { createSlackClient } from "./client.js";
import { createSlackSimulator } from "./simulator.js";

/**
 * The Slack client for a source: the simulator for the demo company, otherwise
 * the source's own token, or the server's SLACK_BOT_TOKEN when it has none.
 * @param {{ config: object }} ctx
 * @param {{ id: string, connector: string, credentials_sealed?: string | null }} source row of `sources`
 */
export function slackClientFor(ctx, source) {
  if (source.connector === "demo") return createSlackSimulator(ctx, source);
  if (source.connector !== "slack") throw new Error(`A ${source.connector} source has no Slack client.`);
  return createSlackClient({ token: tokenFor(ctx.config, source) });
}

function tokenFor(config, source) {
  if (source.credentials_sealed) {
    const token = secretBoxFor(config).open(source.credentials_sealed, source.id);
    if (!token) {
      throw unavailable(
        "The saved Slack token can't be read. ENCRYPTION_KEY may have changed. Remove this source and connect it again.",
      );
    }
    return token;
  }
  if (!config.slack.botToken) {
    throw unavailable("There is no Slack token. Paste a bot token, or set SLACK_BOT_TOKEN on the server.");
  }
  return config.slack.botToken;
}
