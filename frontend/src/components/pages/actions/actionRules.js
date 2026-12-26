// What may happen to a drafted reply, and the exact words that say so.
import { joinNames, plural } from "../shared/format.js";

const REWORDING = "Rewording the draft doesn't change this.";
const STATUS = {
  proposed: { label: "Waiting for you", tone: "orange" },
  blocked: { label: "Blocked", tone: "alarm" },
  sending: { label: "Sending", tone: "plain" },
  sent: { label: "Sent", tone: "lime" },
  rejected: { label: "Rejected", tone: "plain" },
  failed: { label: "Failed", tone: "alarm" },
};

const OPEN = new Set(["proposed", "blocked"]);
const SERVER_ERROR = 500;
const NOT_FOUND = 404;

export const DEMO_NOTICE = "Demo: nothing is sent to Slack";

/** A simulated reply is never described as sent. */
export function statusOf(action) {
  if (action.status === "sent" && action.isSimulated) return { label: "Approved, not sent (demo)", tone: "lime" };
  return STATUS[action.status] ?? { label: action.status, tone: "plain" };
}

export const isOpen = (action) => OPEN.has(action.status);

export const channelLabel = (name) => (name ? `#${name.replace(/^#/, "")}` : "the channel");

export const isDirty = (action, text) => text !== action.draft;

/** Only an unblocked proposal with some text in it can be approved. */
export function canApprove(action, text) {
  return action.status === "proposed" && action.audience?.ok !== false && text.trim().length > 0;
}

export function approveLabel(action) {
  const channel = channelLabel(action.channelName);
  return action.isSimulated ? `Approve for ${channel} (demo, not sent)` : `Post this reply in ${channel}`;
}

export function approveConsequence(action) {
  const channel = channelLabel(action.channelName);
  return action.isSimulated
    ? `${DEMO_NOTICE}. Approving records the text above, exactly as written, as the reply to this thread in ${channel}.`
    : `This posts the text above, exactly as written, as a reply in this thread in ${channel}. Everyone in the channel can read it. It is posted once and can't be undone here.`;
}

/** Why a reply can't go out, naming the documents, or null when it can. */
export function blockedReason(action) {
  if (action.status !== "blocked" && action.audience?.ok !== false) return null;
  const channel = channelLabel(action.channelName);
  const titles = (action.audience?.blockedDocuments ?? []).map((title) => `“${title}”`);
  if (titles.length === 0) return unnamedReason(action.audience, channel);
  const names = joinNames(titles);
  const [isNot, them] = titles.length === 1 ? ["isn't", "it"] : ["aren't", "them"];
  if (action.audience.reason === "public_channel") {
    return `People outside ${channel} can read it too, and ${names} ${isNot} open to all of them. ${REWORDING}`;
  }
  return `Someone in ${channel} can't open ${names}, which this draft is based on. Posting it would show them what's in ${them}. ${REWORDING}`;
}

/** The same when no document can be named. */
function unnamedReason(audience, channel) {
  if (audience?.reason === "public_channel") {
    return `People outside ${channel} can read it too, and we couldn't confirm that all of them can open the documents this draft is based on, so it can't be posted.`;
  }
  if (audience?.unknownMembers > 0) {
    return `${plural(audience.unknownMembers, "person", "people")} in ${channel} couldn't be matched to an account, so we can't tell what they may open. The reply can't be posted.`;
  }
  if (audience && !audience.reason) {
    return "Something this draft is based on has changed or was removed since, so we can't tell who may read it. The draft can't be posted. Reject it and draft a new one.";
  }
  return `We couldn't confirm that everyone in ${channel} can open the documents this draft is based on, so it can't be posted.`;
}

/** One line on the audience check when nothing is blocked. */
export function audienceLine(action) {
  const channel = channelLabel(action.channelName);
  if (!action.audience) {
    return `We couldn't check whether everyone who can read ${channel} can open these documents. It is checked again when you approve, and nothing goes out unless everyone can.`;
  }
  return `Everyone who can read ${channel} can open every document this draft is based on. This is checked again when you approve.`;
}

/**
 * True when a failed request may still have gone through on the server:
 * the connection dropped, or the server broke after it started.
 */
export const isUncertain = (error) => !error.status || error.status >= SERVER_ERROR;

/** True when the draft was decided or removed somewhere else, so there is nothing left to edit. */
export const isGone = (error) => error.code === "already_decided" || error.status === NOT_FOUND;

/** Put the server's version of an action in the list, newest first if it is new. */
export function upsertAction(actions, next) {
  return actions.some((a) => a.id === next.id)
    ? actions.map((a) => (a.id === next.id ? next : a))
    : [next, ...actions];
}

/** What to announce once a decision has gone through. */
export function outcomeLine(action) {
  const channel = channelLabel(action.channelName);
  switch (action.status) {
    case "sent":
      return action.isSimulated ? `Approved. ${DEMO_NOTICE}.` : `Posted in ${channel}.`;
    case "sending":
      return `Slack hasn't confirmed the post in ${channel} yet. Don't send it again; refresh to see the result.`;
    case "failed":
      // The post may have arrived before the connection broke. The server's message says which it was.
      return action.error ?? `Something went wrong. Check the thread in ${channel} in Slack before you try again.`;
    case "rejected":
      return "Rejected. Nothing was posted.";
    case "blocked":
      return "Blocked. Nothing was posted.";
    default:
      return "Draft saved. Nothing was posted.";
  }
}
