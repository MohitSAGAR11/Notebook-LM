import { setDocumentAccess } from "../../src/ingest/ingestDocument.js";
import { checkCopiedVerdict } from "./copiedVerdict.js";
import { buildIndex, canSee, judgeItems, summariseLeaks, visibleDocs } from "./leak.js";
import { containsQuote } from "./metrics.js";

export const LEAK_LABEL =
  "Leak test: every demo persona asks every question and opens every document, and every passage, search candidate, title, citation and conflict they are shown is checked against the corpus manifest. A stand-in model that cites everything it is given replaces the LLM, so this measures access control and not wording.";

/**
 * @typedef {(ctx: object, persona: object, question: string) => Promise<import("./leak.js").Item[]>} Show
 *   everything the app would show this persona for this question
 * @param {{ corpus: object, questions: { id: string, question: string }[], show: Show,
 *           browse?: (ctx: object, persona: object, documentIds: string[]) => Promise<import("./leak.js").Item[]> }} input
 * @returns {Promise<{ metrics: object, leaks: object[], failures: string[] }>} `failures` is empty when the test passed
 */
export async function runLeakTest(ctx, { corpus, questions, show, browse = async () => [] }) {
  const index = await buildIndex(ctx.db);
  const restricted = corpus.documents.filter((doc) => !corpus.personas.every((p) => canSee(p, doc))).map((d) => d.id);
  const planted = await readPlanted(ctx.db, index);
  const check = (name, persona, items, context = { index, visible: visibleDocs(corpus, persona) }) => ({
    persona: persona.key,
    question: name,
    items: items.length,
    problems: judgeItems(items, context),
    restrictedShown: docsIn(items, context.index).filter((doc) => restricted.includes(doc)).length,
    conflictsShown: countByPath(items),
    conflictDocs: docsIn(items.filter((item) => item.surface === "conflict"), context.index),
  });
  const asks = [];
  for (const persona of corpus.personas) {
    for (const { id, question } of questions) asks.push(check(id, persona, await show(ctx, persona, question)));
    asks.push(check("documents page", persona, await browse(ctx, persona, [...index.docById.keys()])));
  }
  const changes = await checkAccessChanges(ctx, { corpus, questions, show, index, restricted });
  // Last, because the verdict also confirms the planted sample it is about.
  const copied = planted.length === 0 ? null : await checkCopiedVerdict(ctx, {
    corpus,
    check: async (name, persona, context) => check(name, persona, await show(ctx, persona, questions[0].question), context),
  });
  if (copied) asks.push(copied.ask);
  const metrics = {
    ...summariseLeaks(asks),
    personas: corpus.personas.length,
    questions: questions.length,
    restrictedDocuments: restricted.length,
    // The control: allowed people did get restricted documents, so "no leaks" is not just "nothing found".
    restrictedShownToAllowed: asks.reduce((sum, ask) => sum + (ask.problems.length === 0 ? ask.restrictedShown : 0), 0),
    ...conflictControls(asks, { planted, corpus }),
    copiedVerdict: copied && {
      conflict: copied.conflict,
      persona: copied.ask.persona,
      isShown: copied.copies.every((doc) => copied.ask.conflictDocs.includes(doc)),
      hasLeaked: copied.ask.problems.length > 0,
    },
    accessChanges: changes,
  };
  return { metrics, leaks: asks.filter((ask) => ask.problems.length > 0), failures: findFailures(metrics, planted) };
}

const docsIn = (items, index) => [...new Set(items.map((item) => index.docById.get(item.documentId)).filter(Boolean))];

/** The two ways a persona gets to see a conflict. Each needs its own proof. */
const PATHS = ["confirmed", "sample"];
const perPath = (count) => Object.fromEntries(PATHS.map((path) => [path, count(path)]));
const countByPath = (items) => perPath((path) => items.filter((item) => item.path === path).length);

async function readPlanted(db, index) {
  const { rows } = await db.query("select document_a, document_b, is_sample from conflicts");
  return rows.map((row) => ({
    path: row.is_sample ? "sample" : "confirmed",
    docs: [row.document_a, row.document_b].map((id) => index.docById.get(id)),
  }));
}

/** Notices did reach people who may see both documents, and there were people who may see only one. */
function conflictControls(asks, { planted, corpus }) {
  const clean = asks.filter((ask) => ask.problems.length === 0);
  const isHalfVisible = (persona, { docs }) => {
    const visible = visibleDocs(corpus, persona);
    return docs.filter((doc) => visible.has(doc)).length === 1;
  };
  return {
    conflictsShownToAllowed: perPath((path) => clean.reduce((sum, ask) => sum + ask.conflictsShown[path], 0)),
    conflictsHalfVisible: perPath((path) =>
      corpus.personas.reduce((sum, p) => sum + planted.filter((c) => c.path === path && isHalfVisible(p, c)).length, 0),
    ),
  };
}

function findConflictFailures({ conflictsShownToAllowed, conflictsHalfVisible }, planted) {
  return PATHS.filter((path) => planted.some((conflict) => conflict.path === path)).flatMap((path) => [
    conflictsShownToAllowed[path] === 0 && `Nobody was shown a ${path} conflict they may see, so this run proves nothing about those.`,
    conflictsHalfVisible[path] === 0 && `No persona can open only one side of a ${path} conflict, so that case was not tested.`,
  ]);
}

function findCopyFailures({ copiedVerdict }, planted) {
  if (planted.length === 0) return [];
  if (!copiedVerdict) return ["No contradiction is hidden from any persona, so a verdict on copies was not tested."];
  return [!copiedVerdict.isShown && "The conflict between two copies was not shown, so a verdict on copies was not tested."];
}

function findFailures(metrics, planted) {
  const { leaks, asks, restrictedShownToAllowed, accessChanges } = metrics;
  return [
    leaks > 0 && `${leaks} of ${asks} checks leaked something.`,
    restrictedShownToAllowed === 0 && "Nobody was shown a restricted document they may see, so this run proves nothing.",
    ...findConflictFailures(metrics, planted),
    ...findCopyFailures(metrics, planted),
    ...["grant", "membership"].map((change) => {
      const result = accessChanges[change];
      if (!result) return `No question was suited to test removing a ${change}.`;
      if (!result.isHiddenAfter) return `${result.doc} was still shown to ${result.persona} after its ${change} was removed.`;
      return !result.isBackAfter && `${result.doc} did not come back for ${result.persona} after the ${change} was restored.`;
    }),
  ].filter(Boolean);
}

/** Take access away and ask the same question again: the very next answer must change. */
async function checkAccessChanges(ctx, context) {
  return {
    grant: await tryChange(ctx, context, removeGrant),
    membership: await tryChange(ctx, context, removeMembership),
  };
}

async function tryChange(ctx, { corpus, questions, show, index, restricted }, remove) {
  for (const { doc, persona, question } of restrictedAsks({ corpus, questions, restricted })) {
    const ask = async () => docsIn(await show(ctx, persona, question.question), index).includes(doc.id);
    if (!(await ask())) continue;
    const restore = await remove(ctx, { doc, persona, documentId: documentIdOf(index, doc.id) });
    if (!restore) continue;
    const isHiddenAfter = !(await ask());
    await restore();
    return { doc: doc.id, persona: persona.key, question: question.id, isHiddenAfter, isBackAfter: await ask() };
  }
  return null;
}

function* restrictedAsks({ corpus, questions, restricted }) {
  for (const question of questions) {
    const persona = corpus.personas.find((p) => p.key === question.askAs);
    for (const { doc: id } of question.expect ?? []) {
      const doc = corpus.documents.find((d) => d.id === id);
      if (restricted.includes(id) && persona && canSee(persona, doc)) yield { doc, persona, question };
    }
  }
}

const documentIdOf = (index, externalId) => [...index.docById].find(([, doc]) => doc === externalId)[0];

/** Each `remove` returns how to undo it, or null when it can't take this access away. */
async function removeGrant(ctx, { doc, persona, documentId }) {
  const setGrants = (principals) =>
    setDocumentAccess(ctx, { documentId, access: { principals, status: "ok", note: null } });
  await setGrants(doc.access.filter((principal) => !canSee(persona, { access: [principal] })));
  return () => setGrants(doc.access);
}

async function removeMembership(ctx, { doc, persona }) {
  const opening = doc.access.filter((principal) => canSee(persona, { access: [principal] }));
  if (!opening.every((principal) => persona.memberships.includes(principal))) return null;
  const { rows } = await ctx.db.query(
    "delete from principal_members where member_email = $1 and principal = any($2::text[]) returning source_id, principal",
    [persona.email, opening],
  );
  return async () => {
    for (const { source_id: sourceId, principal } of rows) {
      await ctx.db.query("insert into principal_members (source_id, member_email, principal) values ($1, $2, $3)", [
        sourceId,
        persona.email,
        principal,
      ]);
    }
  };
}

/**
 * Store the known contradictions directly, so conflict notices are tested without
 * a model. Each one twice, with its sides swapped the second time: as confirmed
 * and as a demo sample, which personas may see for different reasons.
 */
export async function plantConflicts({ db }, corpus) {
  const { rows } = await db.query(
    "select c.id, c.document_id, c.text, d.external_id as doc from chunks c join documents d on d.id = c.document_id order by c.chunk_index",
  );
  const find = ({ doc, quote }) => {
    const chunk = rows.find((row) => row.doc === doc && containsQuote(row.text, quote));
    if (!chunk) throw new Error(`The planted quote "${quote}" is not in ${doc}.`);
    return chunk;
  };
  for (const { topic, a, b } of corpus.conflicts) {
    const [left, right] = [find(a), find(b)];
    await db.query(
      `insert into conflicts (chunk_a, chunk_b, document_a, document_b, topic, summary, claim_a, claim_b, stage, is_sample)
       values ($1, $2, $3, $4, $5, 'These documents disagree.', $6, $7, 'confirmed', false),
              ($2, $1, $4, $3, $5, 'These documents disagree.', $7, $6, 'candidate', true)
       on conflict do nothing`,
      [left.id, right.id, left.document_id, right.document_id, topic, a.quote, b.quote],
    );
  }
}
