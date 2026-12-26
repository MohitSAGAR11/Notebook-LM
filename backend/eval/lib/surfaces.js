import { answerQuestion } from "../../src/answer/answerQuestion.js";
import { principalsForEmail } from "../../src/auth/principals.js";
import { toPublicUser } from "../../src/auth/users.js";
import { listConflicts } from "../../src/conflicts/read.js";
import { listDocuments, readDocument } from "../../src/documents/read.js";
import { searchChunks } from "../../src/search/searchChunks.js";

const CITE_ALL = Array.from({ length: 20 }, (_, i) => `[${i + 1}]`).join(""); // numbers without a passage are ignored

/** Stands in for the LLM in the leak test: cites every passage it was given. */
export const createCitingLlm = () => ({
  isConfigured: () => true,
  complete: async () => ({ text: `This is what I was given. ${CITE_ALL}`, provider: "stand-in", model: "stand-in" }),
});

const fromPassage = (surface) => ({ documentId, chunkId, title, text }) => ({ surface, documentId, chunkId, title, text });
const fromConflict = ({ topic, summary, isSample, a, b }) => [
  ...[a, b].map(({ documentId, title, text, claim }) => ({ surface: "conflict", documentId, title, text, claim })),
  { surface: "conflict", prose: `${topic ?? ""} ${summary}`, path: isSample ? "sample" : "confirmed" },
];

/**
 * Everything the app shows one persona for one question, including the search
 * candidates behind the answer trace. Access is looked up again on every call,
 * as it is for a real request.
 * @returns {Promise<import("./leak.js").Item[]>}
 */
export async function showEverything(ctx, persona, question) {
  const { user, principals } = await readerFor(ctx, persona);
  const search = await searchChunks(ctx, { principals, query: question });
  const reply = await answerQuestion(ctx, { user, principals, question, history: [] });
  const conflicts = [...reply.conflicts, ...(await listConflicts(ctx, { principals }))];
  return [
    ...search.passages.map(fromPassage("passage")),
    ...search.candidates.map(fromPassage("candidate")),
    ...reply.citations.map(fromPassage("citation")),
    ...reply.trace.candidates.map(({ chunkId, title }) => ({ surface: "trace", chunkId, title })),
    { surface: "answer", prose: `${reply.answer} ${reply.trace.rewritten ?? ""}` },
    ...conflicts.flatMap(fromConflict),
  ];
}

/** The documents page: the list, and every document opened by its id, hidden ones included. */
export async function browseDocuments(ctx, persona, documentIds) {
  const reader = await readerFor(ctx, persona);
  const listed = await listDocuments(ctx, reader);
  const opened = [];
  for (const id of documentIds) {
    const page = await readDocument(ctx, reader, id).catch((err) => {
      if (err.status === 404) return null; // the right answer for a hidden document
      throw err;
    });
    if (page) opened.push(page);
  }
  return [
    ...listed.map(({ id, title }) => ({ surface: "document list", documentId: id, title })),
    ...opened.flatMap(({ document, passages }) => [
      { surface: "document", documentId: document.id, title: document.title },
      ...passages.map(({ id, text }) => ({ surface: "document", chunkId: id, text })),
    ]),
  ];
}

async function readerFor(ctx, persona) {
  const { rows } = await ctx.db.query("select * from users where email = $1", [persona.email]);
  return { user: toPublicUser(ctx.config, rows[0]), principals: await principalsForEmail(ctx, persona.email) };
}
