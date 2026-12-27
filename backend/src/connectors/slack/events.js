import { z } from "zod";
import { CONTENT_SUBTYPES } from "./renderThread.js";

const Id = z.string().min(1).max(64);
const InnerMessage = z.looseObject({
  ts: Id.optional(),
  thread_ts: Id.optional(),
  user: z.string().optional(),
  app_id: z.string().optional(),
  subtype: z.string().optional(),
});
const EventEnvelope = z.looseObject({
  type: z.literal("event_callback"),
  team_id: Id,
  api_app_id: z.string().optional(),
  event_id: Id,
  authorizations: z.array(z.looseObject({ user_id: z.string().nullish(), is_bot: z.boolean().optional() })).nullish(),
  event: InnerMessage.extend({
    type: z.string(),
    channel: z.unknown(),
    deleted_ts: Id.optional(),
    message: InnerMessage.optional(),
    previous_message: InnerMessage.optional(),
  }),
});

const CHANNEL_GONE_EVENTS = new Set([
  "channel_left",
  "group_left",
  "channel_archive",
  "group_archive",
  "channel_deleted",
  "group_deleted",
]);

/** What a stored job may contain: ids only. Message text never enters the jobs table. */
export const JobPayload = z.object({
  teamId: Id,
  change: z.enum(["thread", "members", "channel_gone"]),
  channelId: Id,
  threadTs: Id.nullish(),
  messageTs: Id.nullish(),
  joinedUserId: Id.nullish(),
  leftUserId: Id.nullish(),
});

/**
 * Reduce a verified Slack event to the change it asks for.
 * @param {unknown} body parsed JSON of an `event_callback`
 * @returns {{ eventId: string, payload: z.infer<typeof JobPayload> } | null} null when there is nothing to do
 */
export function readSlackEvent(body) {
  const parsed = EventEnvelope.safeParse(body);
  if (!parsed.success) return null;
  const { event, team_id: teamId, event_id: eventId } = parsed.data;
  if (typeof event.channel !== "string" || !event.channel) return null;

  const change = readChange(event, parsed.data);
  return change && { eventId, payload: { teamId, channelId: event.channel, ...change } };
}

function readChange(event, envelope) {
  if (event.type === "message") return readMessage(event, envelope);
  if (event.type === "member_joined_channel") return { change: "members", joinedUserId: event.user };
  if (event.type === "member_left_channel") return { change: "members", leftUserId: event.user };
  return CHANNEL_GONE_EVENTS.has(event.type) ? { change: "channel_gone" } : null;
}

function readMessage(event, envelope) {
  if (event.subtype === "message_deleted") {
    if (!event.deleted_ts || isOwn(event.previous_message, envelope)) return null;
    // Not every deletion says which thread it was in; the job looks that up.
    return { change: "thread", threadTs: event.previous_message?.thread_ts ?? null, messageTs: event.deleted_ts };
  }
  const message = event.subtype === "message_changed" ? event.message : event;
  const isTombstone = message?.subtype === "tombstone"; // a deleted parent that still has replies
  if (!message?.ts || isOwn(message, envelope)) return null;
  if (!isTombstone && !CONTENT_SUBTYPES.has(message.subtype)) return null;
  return { change: "thread", threadTs: message.thread_ts ?? message.ts, messageTs: message.ts };
}

/** This app's own posts, which must not come back in as something to index. */
function isOwn(message, { api_app_id: appId, authorizations }) {
  if (!message) return false;
  if (appId && message.app_id === appId) return true;
  return Boolean(authorizations?.some((a) => a.is_bot && a.user_id && a.user_id === message.user));
}
