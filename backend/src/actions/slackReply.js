import { answerQuestion } from "../answer/answerQuestion.js";
import { BEST_PASSAGES } from "../answer/contextSize.js";
import { SlackError } from "../connectors/slack/client.js";
import { mentionedUserIds, questionIn, renderThread } from "../connectors/slack/renderThread.js";
import { openWorkspace } from "../connectors/slack/workspace.js";
import { badRequest, HttpError, notFound, unavailable } from "../lib/errors.js";
import { checkAudience } from "./audience.js";
import { draftFromAnswer, draftFromPassage, escapeForSlack, MAX_REPLY_CHARS } from "./draft.js";
import {
  addEvent,
  closeStaleSends,
  createAction,
  findOwnAction,
  listOwnActions,
  moveAction,
  purgeOldDemoActions,
  toAction,
  toStoredAudience,
  UNKNOWN_OUTCOME,
} from "./store.js";
import { findThread, listChannels } from "./threads.js";
import { documentsSentToModel } from "./usedDocuments.js";

export { checkAudience };

/**
 * Draft a reply, edit it, approve it, post it once. Nothing here runs because
 * of what a document or message says: only src/routes/actions.js calls it, for
 * a signed-in person.
 *
 * proposed -> sending -> sent | failed
 *    |  \-> blocked -> rejected
 *    \----> rejected
 */

const NO_THREAD = "That thread isn't available. It may have been deleted, or you may not be in that channel.";
const NO_ACTION = "That draft isn't available any more.";
const NOTHING_TO_DRAFT = "The documents you can see don't answer this thread, so there's nothing to draft from.";
const conflict = (message, code) => new HttpError(409, message, { code });

/**
 * @param {object} ctx
 * @param {{ user: object, principals: string[], sessionId: string | null, sourceId: string, channelId: string, threadTs: string }} request
 *   sessionId keeps visitors who share a demo account apart; it never adds access
 * @param {{ answerQuestion?: typeof answerQuestion }} [deps] replaced in tests
 * @returns {Promise<object>} the contract's Action
 */
export async function proposeReply(ctx, request, deps = {}) {
  const { user, principals, sessionId, channelId, threadTs } = request;
  const found = await findThread(ctx, request);
  if (!found) throw notFound(NO_THREAD);

  const { source, channel } = found;
  const thread = await readThread(ctx, source, channel, threadTs);
  const question = questionIn(thread);
  const answer = deps.answerQuestion ?? answerQuestion;
  // Every passage the model gets must be open to the whole channel, so more of them would block more replies.
  const response = await answer(ctx, { user, principals, question, history: [], maxPassages: BEST_PASSAGES });
  const { draft, citations } = draftFrom(response, found.documentId);

  const used = await documentsBehind(ctx, response, citations);
  const audience = await checkAudience(ctx, { source, channelId, ...used });
  const { documentIds } = used;
  const row = await createAction(ctx, { user, sessionId, source, channel, threadTs, thread, question, draft, citations, documentIds, audience });
  return toAction(row);
}

/**
 * A written answer may hold anything the model read. Without a model the draft
 * is one quoted passage and nothing else, so only that document counts.
 */
const documentsBehind = async (ctx, response, citations) =>
  response.status === "answered"
    ? documentsSentToModel(ctx, response)
    : { documentIds: citations.map((c) => c.documentId), isComplete: true };

/** The thread as it is in Slack now, which may be newer than the last sync. */
async function readThread(ctx, source, channel, threadTs) {
  try {
    const { client, self, directory } = await openWorkspace(ctx, source);
    const messages = await client.replies(channel.id, threadTs);
    const people = await directory.people(mentionedUserIds(messages));
    const thread = renderThread({ messages, people, self, channelName: channel.name });
    if (thread) return thread;
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
    if (err.code !== "thread_not_found") {
      throw unavailable("Slack didn't answer, so there's no draft. Try again in a minute.", { cause: err });
    }
  }
  throw notFound(NO_THREAD);
}

function draftFrom({ status, answer, citations }, threadDocumentId) {
  if (status === "answered" && citations.length > 0) return { draft: draftFromAnswer({ answer, citations }), citations };
  // Without a model, the best match is often the thread itself, which would only repeat the question.
  const passage = status === "passages" ? citations.find((c) => c.documentId !== threadDocumentId) : null;
  if (!passage) throw new HttpError(422, NOTHING_TO_DRAFT, { code: "nothing_to_draft" });
  return { draft: draftFromPassage(passage), citations: [{ ...passage, n: 1 }] };
}

/** Change the wording. The documents behind it stay, so an edit can't take a document out of the audience check. */
export async function editDraft(ctx, { user, principals, sessionId, actionId, draft }) {
  const action = await requireOwn(ctx, { user, principals, sessionId, actionId });
  assertSendable(draft);
  const row = await moveAction(ctx, {
    id: action.id,
    from: ["proposed"],
    set: { draft },
    event: "edited",
    actorId: user.id,
    detail: { draft },
  });
  if (!row) throw alreadyDecided(await requireOwn(ctx, { user, principals, sessionId, actionId }));
  return toAction(row);
}

export async function rejectReply(ctx, { user, principals, sessionId, actionId }) {
  const action = await requireOwn(ctx, { user, principals, sessionId, actionId });
  const row = await moveAction(ctx, {
    id: action.id,
    from: ["proposed", "blocked"],
    set: { status: "rejected" },
    event: "rejected",
    actorId: user.id,
  });
  if (!row) throw alreadyDecided(await requireOwn(ctx, { user, principals, sessionId, actionId }));
  return toAction(row);
}

/**
 * Post exactly `text`, once. Who can read the channel is checked again right
 * before: members come and go, and a private channel can be made public.
 */
export async function approveReply(ctx, { user, principals, sessionId, actionId, text }) {
  const action = await requireOwn(ctx, { user, principals, sessionId, actionId });
  if (action.status !== "proposed") throw alreadyDecided(action);
  assertSendable(text);

  const source = await sourceOf(ctx, action);
  const audience = await checkAudience(ctx, { source, channelId: action.channel_id, documentIds: action.used_document_ids });
  if (!audience.ok) return refuse(ctx, { action, user, audience });

  const claimed = await moveAction(ctx, {
    id: action.id,
    from: ["proposed"], // of two clicks at once, only one gets past this
    set: { status: "sending", approved_text: text, approved_by: user.id, approved_at: ctx.now(), audience_check: toStoredAudience(audience) },
    event: "approved",
    actorId: user.id,
    detail: { text, audience },
  });
  if (!claimed) throw alreadyDecided(await requireOwn(ctx, { user, principals, sessionId, actionId }));
  return toAction(await send(ctx, source, claimed));
}

async function refuse(ctx, { action, user, audience }) {
  if (!audience.isChecked) {
    await addEvent(ctx.db, action.id, "audience_unchecked", user.id);
    // Not a 5xx: nothing was posted, and the client treats a 5xx as "it may have been".
    throw conflict("Nothing was posted: Slack didn't say who can read this channel. Try again in a minute.", "audience_unchecked");
  }
  const row = await moveAction(ctx, {
    id: action.id,
    from: ["proposed"],
    set: { status: "blocked", audience_check: toStoredAudience(audience) },
    event: "blocked",
    actorId: user.id,
    detail: { audience },
  });
  if (!row) throw conflict("This draft was already handled in another window.", "already_decided");
  return toAction(row);
}

/** One attempt. Whatever happens, the action never becomes sendable again. */
async function send(ctx, source, action) {
  const settle = (set, event, detail) => moveAction(ctx, { id: action.id, from: ["sending"], set, event, detail });
  let posted;
  try {
    const text = escapeForSlack(action.approved_text);
    posted = await ctx.slackClientFor(source).postMessage({ channelId: action.channel_id, threadTs: action.thread_ts, text });
  } catch (err) {
    // Only a clear "no" from Slack proves that nothing was posted.
    const isRefused = err instanceof SlackError && !err.isOutcomeUnknown;
    console.error(`[actions] reply ${action.id} not confirmed: ${err.message}`);
    const error = isRefused ? `Slack didn't accept this reply (${err.code}), so nothing was posted.` : UNKNOWN_OUTCOME;
    return settle({ status: "failed", error }, "failed", { reason: err.code ?? "unknown", isOutcomeUnknown: !isRefused });
  }
  return settle({ status: "sent", sent_at: ctx.now(), external_ref: posted.ts }, "sent", { ts: posted.ts });
}

/** @returns {Promise<{ actions: object[], channels: object[] }>} only what this person can see right now */
export async function listActions(ctx, { user, principals, sessionId }) {
  await closeStaleSends(ctx);
  await purgeOldDemoActions(ctx);
  const [rows, channels] = await Promise.all([
    listOwnActions(ctx, { user, principals, sessionId }),
    listChannels(ctx, { user, principals }),
  ]);
  return { actions: rows.map(toAction), channels };
}

async function requireOwn(ctx, request) {
  const action = await findOwnAction(ctx, request);
  if (!action) throw notFound(NO_ACTION);
  return action;
}

async function sourceOf(ctx, action) {
  const { rows } = await ctx.db.query("select * from sources where id = $1", [action.source_id]);
  if (!rows[0]) throw notFound(NO_ACTION);
  return rows[0];
}

function assertSendable(text) {
  if (!text.trim()) throw badRequest("Write something first.");
  if (escapeForSlack(text).length > MAX_REPLY_CHARS) {
    throw badRequest(`That's too long for one Slack message. Keep it under ${MAX_REPLY_CHARS} characters.`);
  }
}

const DECIDED = {
  blocked: "This draft is blocked, because not everyone who can read the channel may see the documents it uses.",
  sending: "This reply is already being posted.",
  sent: "This reply was already posted.",
  rejected: "This draft was already rejected.",
  failed: "This reply already failed. Start a new draft from the thread.",
};
const alreadyDecided = (action) => conflict(DECIDED[action.status] ?? "This draft was already handled.", "already_decided");
