import { visibleTo } from "../../src/auth/principals.js";
import { testConfig, testCtx } from "../helpers/fakes.js";
import { addSource } from "../helpers/seed.js";
import { createFakeSlack, TEAM } from "./fakeSlack.js";

export const SECRET = "slack-signing-secret";
export const HR = `slack-channel:${TEAM}/C1`;
const START = 1_772_600_000;
export const ts = (minute) => `${START + minute * 60}.000100`;
export const say = (user, minute, text, extra = {}) => ({ type: "message", user, ts: ts(minute), text, ...extra });

/** Two channels: hr (Ada, Ben) and a private leads channel (Ada only). */
export const workspace = () =>
  createFakeSlack({
    users: {
      U1: { real_name: "Ada Park", email: "ada@x.com" },
      U2: { real_name: "Ben Ito", email: "ben@x.com" },
      U3: { real_name: "Guest Person" },
    },
    channels: {
      C1: {
        name: "hr",
        members: ["UBOT", "U1", "U2"],
        messages: [
          say("U1", 0, "How many vacation days carry over?"),
          say("U2", 5, "Five days carry over into the next year, <@U1>.", { thread_ts: ts(0) }),
          say("U2", 60, "Expense claims are due by the fifth of each month."),
          say("U1", 90, "lunch!"),
        ],
      },
      C2: {
        name: "leads",
        isPrivate: true,
        members: ["UBOT", "U1"],
        messages: [say("U1", 10, "We plan to close the Leeds warehouse in October.")],
      },
    },
  });

export async function connect(db, slack, overrides = {}) {
  const source = await addSource(db, { connector: "slack", name: "Team Slack", config: { teamId: TEAM } });
  const config = testConfig({ SLACK_SIGNING_SECRET: SECRET });
  const ctx = testCtx({ db, config, slackClientFor: () => slack.client(), ...overrides });
  return { ctx, source };
}

export async function storedDocs(db) {
  const { rows } = await db.query(
    `select d.external_id as id, d.title, d.kind, d.url, d.metadata,
            (select string_agg(c.text, ' ' order by c.chunk_index) from chunks c where c.document_id = d.id) as text,
            (select array_agg(a.principal) from document_acl a where a.document_id = d.id) as principals
     from documents d order by d.external_id`,
  );
  return rows;
}

export const docIds = async (db) => (await storedDocs(db)).map((d) => d.id);

export async function members(db, principal) {
  const { rows } = await db.query("select member_email from principal_members where principal = $1 order by 1", [principal]);
  return rows.map((r) => r.member_email);
}

/** Titles this person can see, through the real permission check. */
export async function visibleTitles(db, principals) {
  const { rows } = await db.query(`select d.title from documents d where ${visibleTo("d", "$1")} order by 1`, [principals]);
  return rows.map((r) => r.title);
}
