import { principalsForEmail } from "../../src/auth/principals.js";
import { syncSlackSource } from "../../src/connectors/slack/syncSlackSource.js";
import { addDocument, addSource, addUser } from "../helpers/seed.js";
import { connect, HR, say, ts, workspace } from "../slack/setup.js";

export const THREAD = ts(0);
const CARRY = "Up to ten unused vacation days carry over into the next year.";

/** Ada and Ben are in #hr, a private channel with a question about vacation days. */
export async function office(db, overrides = {}) {
  const slack = workspace();
  slack.state.channels.C1.isPrivate = true; // publicChannel.test.js covers the other case
  const { ctx, source } = await connect(db, slack, overrides);
  await syncSlackSource(ctx, source);
  const files = await addSource(db, { connector: "upload", name: "Files" });
  const add = (title, principals, text = CARRY) => addDocument(db, { sourceId: files.id, title, principals, passages: [text] });
  const users = {
    ada: await person(db, "ada@x.com", "Ada Park"),
    ben: await person(db, "ben@x.com", "Ben Ito"),
    eve: await person(db, "eve@x.com", "Eve Lund"),
  };
  return {
    slack,
    ctx,
    source,
    users,
    open: await add("Leave policy", [HR]),
    channel: HR,
    add,
    adaOnly: await add("Salary bands", ["user:ada@x.com"]),
    as: async (name) => ({ user: users[name], principals: await principalsForEmail(ctx, users[name].email) }),
    thread: { sourceId: source.id, channelId: "C1", threadTs: THREAD },
  };
}

async function person(db, email, name) {
  const row = await addUser(db, { email, name });
  return { id: row.id, email, name, isDemo: false, isAdmin: false };
}

/**
 * Stands in for answerQuestion and records what it was asked. `alsoSent` are
 * documents whose passages went to the model without being cited.
 */
export function answers(documents, { status = "answered", answer = "**Ten** days carry over [1].", alsoSent = [] } = {}) {
  const asked = [];
  const citations = documents.map((doc, i) => ({
    n: i + 1,
    chunkId: doc.chunks[0].id,
    documentId: doc.id,
    title: doc.title,
    url: null,
    text: doc.chunks[0].text,
  }));
  return {
    asked,
    answerQuestion: async (_ctx, input) => {
      asked.push(input);
      const candidates = [...documents, ...alsoSent].map((doc) => ({ chunkId: doc.chunks[0].id, title: doc.title, isUsed: true }));
      return { status, answer, citations: status === "refused" ? [] : citations, trace: { candidates } };
    },
  };
}

export const eventsOf = async (db, id) =>
  (await db.query("select event from action_events where action_id = $1 order by id", [id])).rows.map((r) => r.event);

export { say, ts };
