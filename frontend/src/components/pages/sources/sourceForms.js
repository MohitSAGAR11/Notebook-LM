// Reading what an admin pasted, and saying what a sync did.
import { formatSince, plural } from "../shared/format.js";

const CONNECTORS = { drive: "Google Drive", slack: "Slack", upload: "Uploaded files", demo: "Demo company" };
const FOLDER_ID = /^[A-Za-z0-9_-]{10,}$/;
const FOLDER_IN_PATH = /\/folders\/([A-Za-z0-9_-]{10,})/;

export const connectorName = (source) => CONNECTORS[source.connector] ?? source.connector;

/** Only synced connectors can be refreshed or removed here. */
export const canManage = (source) => source.connector === "drive" || source.connector === "slack";

/** Accepts a Drive folder link or a bare id. Returns the id, or null. */
export function folderIdFrom(input) {
  const value = input.trim();
  if (FOLDER_ID.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null; // neither an id nor a link
  }
  if (url.hostname !== "drive.google.com") return null;
  const id = url.pathname.match(FOLDER_IN_PATH)?.[1] ?? url.searchParams.get("id");
  return id && FOLDER_ID.test(id) ? id : null;
}

/** The address to share the folder with, read from a pasted key. Null if it isn't a service account key. */
export function serviceAccountEmail(json) {
  try {
    const key = JSON.parse(json);
    return key?.type === "service_account" && typeof key.client_email === "string" ? key.client_email : null;
  } catch {
    return null; // still being typed, or not JSON
  }
}

/** @returns {{ problems: Record<string, string>, body: object|null }} */
export function readDriveForm({ name, folder, key }) {
  const folderId = folderIdFrom(folder);
  const problems = {
    ...(name.trim() ? {} : { name: "Give this folder a name you will recognise." }),
    ...(folderId ? {} : { folder: "Paste the folder's link from Google Drive, or its id." }),
    ...(!key.trim() || serviceAccountEmail(key) ? {} : { key: "This isn't a service account key. Paste the whole JSON file from Google Cloud." }),
  };
  if (Object.keys(problems).length > 0) return { problems, body: null };
  const serviceAccountJson = key.trim();
  return { problems, body: { name: name.trim(), folderId, ...(serviceAccountJson ? { serviceAccountJson } : {}) } };
}

export function readSlackForm({ name, token }) {
  const botToken = token.trim();
  const problems = {
    ...(name.trim() ? {} : { name: "Give this workspace a name you will recognise." }),
    ...(!botToken || botToken.startsWith("xoxb-") ? {} : { token: "A bot token starts with xoxb-. You find it under OAuth & Permissions in your Slack app." }),
  };
  if (Object.keys(problems).length > 0) return { problems, body: null };
  return { problems, body: { name: name.trim(), ...(botToken ? { botToken } : {}) } };
}

export function statusOf(source) {
  if (!canManage(source)) return { label: "Built in", tone: "plain" };
  if (source.status === "syncing") return { label: "Syncing now", tone: "plain" };
  if (source.status === "error") return { label: "Last sync failed", tone: "alarm" };
  if (!source.lastSyncedAt) return { label: "Not synced yet", tone: "plain" };
  if (source.lastError) return { label: "Synced, with problems", tone: "orange" };
  return { label: "Up to date", tone: "lime" };
}

export function lastSyncLine(source, now) {
  const since = formatSince(source.lastSyncedAt, now);
  return since ? `Last synced ${since}` : "Never synced";
}

/** What a failed sync means for readers. The server hides what it could no longer check. */
export const hiddenLine = ({ connector }) =>
  connector === "slack"
    ? "Where we couldn't read who is in a channel, its threads are hidden from everyone until a sync works again."
    : "The affected files can only be seen by admins until a sync works again.";

const DRIVE_FILE = "https://drive.google.com/open?id=";

/** Files that couldn't be read in the last sync, with the reason and a link for the admin to check them. */
export const failedFiles = ({ connector, stats }) =>
  (stats?.failures ?? []).map(({ externalId, reason }) => ({
    id: externalId,
    reason,
    href: connector === "drive" ? `${DRIVE_FILE}${encodeURIComponent(externalId)}` : null,
  }));

/** Files of a kind that has no text we can read, such as videos. */
export function skippedLine(stats) {
  const count = stats?.skipped ?? 0;
  if (count === 0) return null;
  return `${plural(count, "file")} skipped, because the app can't read that kind of file.`;
}

/** "3 added, 1 removed, 40 unchanged." Null when there is nothing to report. */
export function changesLine(stats) {
  if (!stats) return null;
  const { added = 0, updated = 0, removed = 0, unchanged = 0 } = stats;
  const changes = [
    added > 0 && `${added} added`,
    updated > 0 && `${updated} updated`,
    removed > 0 && `${removed} removed`,
  ].filter(Boolean);
  const kept = `${unchanged} unchanged`;
  return changes.length > 0 ? `${changes.join(", ")}, ${kept}.` : `Nothing changed, ${kept}.`;
}

/** What is hidden because we couldn't read who may open it. Admins still see Drive files, but not Slack threads. */
export function restrictedLine({ connector, stats }) {
  const count = stats?.restricted ?? 0;
  if (count === 0) return null;
  if (connector === "slack") {
    return `${plural(count, "thread")} ${count === 1 ? "is" : "are"} hidden from everyone, because we couldn't read who is in the channel.`;
  }
  return `${plural(count, "document")} can only be seen by admins, because we couldn't read who else may open ${count === 1 ? "it" : "them"}.`;
}
