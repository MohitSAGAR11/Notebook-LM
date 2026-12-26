import { visibleTo } from "../auth/principals.js";
import { isThread } from "./threads.js";

/** SQL for the actions table. Every change of status is written together with its event. */

const RECENT_LIMIT = 50;
const DEMO_KEEP_DAYS = 1;
const STALE_SEND_MINUTES = 2; // far longer than a request to Slack may take

export const UNKNOWN_OUTCOME =
  "Slack didn't confirm this reply, so it may have been posted. Check the thread in Slack before you write another one.";

/**
 * The thread and every document behind the draft are still visible to these principals.
 * Without this, an old draft would keep showing what its author lost access to.
 */
const stillVisible = (param) => `
  exists (select 1 from documents t where t.source_id = a.source_id
            and ${isThread("t", "a.channel_id", "a.thread_ts")} and ${visibleTo("t", param)})
  and not exists (select 1 from unnest(a.used_document_ids) as used (id)
                  where not exists (select 1 from documents d where d.id = used.id and ${visibleTo("d", param)}))`;

/**
 * Visitors share the demo accounts, so each browser session only gets its own
 * drafts. Null for a real person, who sees theirs wherever they sign in.
 */
function demoSession({ user, sessionId }) {
  if (!user.isDemo) return null;
  if (!sessionId) throw new Error("A demo person's drafts need a session id.");
  return sessionId;
}

export async function createAction(ctx, action) {
  const { user, source, channel, threadTs, thread, question, draft, citations, documentIds, audience } = action;
  return ctx.db.tx(async (tx) => {
    const { rows } = await tx.query(
      `insert into actions (kind, status, is_simulated, requested_by, source_id, channel_id, channel_name, thread_ts,
                            thread_excerpt, question, draft, used_document_ids, citations, audience_check, session_id)
       values ('slack_reply', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid[], $12, $13, $14) returning *`,
      [
        audience.isChecked && !audience.ok ? "blocked" : "proposed",
        source.connector === "demo",
        user.id,
        source.id,
        channel.id,
        channel.name,
        threadTs,
        thread.excerpt,
        question,
        draft,
        documentIds,
        JSON.stringify(citations),
        toStoredAudience(audience),
        demoSession(action),
      ],
    );
    await addEvent(tx, rows[0].id, "proposed", user.id, { draft, audience });
    return rows[0];
  });
}

/** `$1` principals, `$2` user, `$3` demo session or null. */
const OWN = `a.requested_by = $2 and ($3::text is null or a.session_id = $3) and ${stillVisible("$1")}`;
const ownParams = (request) => [request.principals, request.user.id, demoSession(request)];

/** @returns {Promise<object | null>} null unless it is this person's and they can still see everything in it */
export async function findOwnAction(ctx, { actionId, ...request }) {
  const { rows } = await ctx.db.query(`select a.* from actions a where a.id = $4 and ${OWN}`, [...ownParams(request), actionId]);
  return rows[0] ?? null;
}

export async function listOwnActions(ctx, request) {
  const { rows } = await ctx.db.query(
    `select a.* from actions a where ${OWN} order by a.created_at desc limit $4`,
    [...ownParams(request), RECENT_LIMIT],
  );
  return rows;
}

const CHANGEABLE = new Set(["status", "draft", "approved_text", "approved_by", "approved_at", "audience_check", "sent_at", "external_ref", "error"]);

/**
 * Change an action only if it is still in one of the `from` states, and record
 * the event. The check and the change are one statement, so of two requests at
 * the same moment exactly one gets the row.
 * @returns {Promise<object | null>} null when someone else was first
 */
export async function moveAction(ctx, { id, from, set, event, actorId = null, detail = {} }) {
  const columns = Object.keys(set);
  const unknown = columns.find((name) => !CHANGEABLE.has(name));
  if (unknown) throw new Error(`Column ${unknown} can't be changed.`);
  const assignments = columns.map((name, i) => `${name} = $${i + 3}`);
  return ctx.db.tx(async (tx) => {
    const { rows } = await tx.query(
      `update actions set ${[...assignments, "updated_at = now()"].join(", ")}
       where id = $1 and status = any($2::text[]) returning *`,
      [id, from, ...Object.values(set)],
    );
    if (rows.length === 0) return null;
    await addEvent(tx, id, event, actorId, detail);
    return rows[0];
  });
}

export async function addEvent(db, actionId, event, actorId, detail = {}) {
  await db.query("insert into action_events (action_id, event, actor_id, detail) values ($1, $2, $3, $4)", [
    actionId,
    event,
    actorId,
    JSON.stringify(detail),
  ]);
}

/** A server that stopped mid-send can't say what happened, so say that and never send again. */
export async function closeStaleSends(ctx) {
  await ctx.db.query(
    `with stale as (
       update actions set status = 'failed', error = $1, updated_at = now()
       where status = 'sending' and updated_at < now() - make_interval(mins => $2) returning id)
     insert into action_events (action_id, event, detail) select id, 'failed', '{"reason":"stopped_while_sending"}' from stale`,
    [UNKNOWN_OUTCOME, STALE_SEND_MINUTES],
  );
}

export async function purgeOldDemoActions(ctx) {
  await ctx.db.query("delete from actions where is_simulated and created_at < now() - make_interval(days => $1)", [
    DEMO_KEEP_DAYS,
  ]);
}

export const toStoredAudience = (audience) => JSON.stringify({ ...audience, checkedAt: new Date().toISOString() });

/** The contract's Action. Only for the person who asked for it. */
export const toAction = (row) => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  isSimulated: row.is_simulated,
  channelId: row.channel_id,
  channelName: row.channel_name,
  threadTs: row.thread_ts,
  threadExcerpt: row.thread_excerpt,
  question: row.question,
  draft: row.draft,
  approvedText: row.approved_text,
  citations: row.citations,
  audience: toAudience(row.audience_check),
  sentAt: row.sent_at,
  error: row.error,
  createdAt: row.created_at,
});

/** Null means it couldn't be checked yet; approving checks again either way. */
const toAudience = (check) => {
  if (!check?.isChecked) return null;
  const { ok, reason = null, blockedDocuments, unknownMembers } = check;
  return { ok, reason, blockedDocuments, unknownMembers };
};
