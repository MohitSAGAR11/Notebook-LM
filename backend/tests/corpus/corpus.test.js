import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { containsQuote } from "../../eval/lib/metrics.js";
import { loadCorpus } from "../../eval/loadCorpus.js";
import { chunkSections } from "../../src/ingest/chunker.js";
import { suggestionsFor } from "../../src/demo/suggestions.js";
import { canSee } from "./access.js";

const corpus = loadCorpus();
const { documents, personas, staff, channels, conflicts, nearMisses, suggestions, company } = corpus;
const byId = new Map(documents.map((doc) => [doc.id, doc]));
const people = [...personas, ...staff];
const COMPANY_WIDE = `domain:${company.domain}`;
const PERSONAS = ["intern", "hr", "finance", "ceo"];
const QUOTE_LENGTH = { min: 40, max: 200 };

const duplicates = (values) => values.filter((value, i) => values.indexOf(value) !== i);

/** The passages people will search, as the app stores them. */
const passages = new Map(documents.map((doc) => [doc.id, chunkSections(doc.sections).map((chunk) => chunk.text)]));

function assertQuote({ doc, quote }, label) {
  const document = byId.get(doc);
  assert.ok(document, `${label}: unknown document ${doc}`);
  assert.ok(document.text.includes(quote), `${label}: "${quote}" is not in ${document.file}`);
  assert.ok(quote.length >= QUOTE_LENGTH.min && quote.length <= QUOTE_LENGTH.max, `${label}: ${quote.length} characters`);
  assert.ok(passages.get(doc).some((text) => containsQuote(text, quote)), `${label}: no passage of ${doc} holds the quote`);
}

test("the corpus has the agreed size and mix", () => {
  const threads = documents.filter((doc) => doc.kind === "thread");
  assert.ok(documents.length >= 40 && documents.length <= 50, `${documents.length} documents`);
  assert.equal(threads.length, 8);
  assert.ok(documents.filter((doc) => !doc.access.includes(COMPANY_WIDE)).length >= 12);
  assert.ok(conflicts.length >= 8);
  assert.ok(nearMisses.length >= 6);
});

test("every manifest entry is complete and matches one file", () => {
  assert.deepEqual(duplicates(documents.map((doc) => doc.id)), []);
  assert.deepEqual(duplicates(documents.map((doc) => doc.title)), []);
  const files = ["docs", "threads"].flatMap((dir) =>
    readdirSync(new URL(`../../eval/corpus/${dir}/`, import.meta.url)).map((name) => `${dir}/${name}`),
  );
  assert.deepEqual(documents.map((doc) => doc.file).sort(), files.sort());
  for (const doc of documents) {
    assert.ok(["file", "thread"].includes(doc.kind), doc.id);
    assert.equal(new Date(doc.updatedAt).toISOString().slice(0, 19), doc.updatedAt.slice(0, 19), doc.id);
    assert.ok(people.some((person) => person.email === doc.ownerEmail), `${doc.id}: owner ${doc.ownerEmail}`);
    assert.ok(doc.tags.length > 0, doc.id);
    assert.ok(doc.sections.length > 0 && doc.sections.every((s) => s.heading && s.text && s.page === null), doc.id);
  }
});

test("grants and memberships use principals the schema accepts, and never public ones", () => {
  const grant = /^(user:|group:|domain:|slack-channel:).+$/; // document_acl, minus 'anyone' and 'admin'
  const membership = /^(group:.+|slack-channel:demo\/.+)$/; // principal_members
  for (const doc of documents) {
    assert.ok(doc.access.length > 0, `${doc.id} is visible to nobody`);
    for (const principal of doc.access) assert.match(principal, grant, doc.id);
  }
  for (const person of people) for (const principal of person.memberships) assert.match(principal, membership, person.email);

  const held = new Set([COMPANY_WIDE, ...people.flatMap((person) => person.memberships)]);
  for (const doc of documents) for (const principal of doc.access) assert.ok(held.has(principal), `nobody holds ${principal}`);
});

test("the four personas are complete and use the reserved domain", () => {
  assert.deepEqual(personas.map((p) => p.key), PERSONAS);
  assert.deepEqual(duplicates(people.map((p) => p.email)), []);
  for (const person of people) {
    assert.ok(person.name && person.title);
    assert.ok(person.email.endsWith(`@${company.domain}`) && person.email === person.email.toLowerCase());
  }
  for (const persona of personas) assert.ok(persona.blurb);
});

test("channel members and personal memberships agree", () => {
  for (const channel of channels) {
    const holders = people.filter((p) => p.memberships.includes(`slack-channel:${company.slackTeam}/${channel.id}`));
    assert.deepEqual(holders.map((p) => p.email).sort(), [...channel.members].sort(), channel.name);
  }
  const emailOf = (key) => personas.find((p) => p.key === key).email;
  assert.ok(channels.some((c) => c.members.includes(emailOf("intern"))));
  const others = ["intern", "finance", "ceo"].map(emailOf);
  assert.ok(channels.some((c) => c.members.includes(emailOf("hr")) && !c.members.some((m) => others.includes(m))), "an HR-only channel");
});

test("a thread is visible to its channel only, and only members write in it", () => {
  const emailByName = new Map(people.map((p) => [p.name, p.email]));
  for (const doc of documents.filter((d) => d.kind === "thread")) {
    const channel = channels.find((c) => c.id === doc.channel);
    assert.deepEqual(doc.access, [`slack-channel:${company.slackTeam}/${channel.id}`], doc.id);
    assert.ok(doc.title.startsWith(`#${channel.name}: `), doc.id);
    assert.ok(doc.thread.messages.length > 1, doc.id);
    assert.deepEqual(duplicates(doc.thread.messageTs), [], doc.id);
    for (const message of doc.thread.messages) {
      assert.ok(message.text, doc.id);
      assert.ok(channel.members.includes(emailByName.get(message.user)), `${message.user} is not in #${channel.name}`);
    }
    const last = new Date(Math.floor(Number(doc.thread.messageTs.at(-1))) * 1000);
    assert.equal(last.toISOString().slice(0, 16), doc.updatedAt.slice(0, 16), `${doc.id}: last message time`);
    assert.equal(doc.thread.threadTs, doc.thread.messageTs[0]);
  }
});

test("planted conflicts quote two different documents, exactly", () => {
  assert.deepEqual(duplicates(conflicts.map((c) => c.id)), []);
  for (const { id, topic, a, b, kind } of conflicts) {
    assert.ok(topic, id);
    assert.ok(["outdated", "disagree"].includes(kind), id);
    assert.notEqual(a.doc, b.doc, id);
    assertQuote(a, id);
    assertQuote(b, id);
    assert.ok(personas.some((p) => canSee(p, byId.get(a.doc)) && canSee(p, byId.get(b.doc))), `${id}: no persona sees both sides`);
    if (kind === "outdated") assert.ok(byId.get(a.doc).updatedAt < byId.get(b.doc).updatedAt, `${id}: b must be newer`);
  }
});

test("near misses are real quotes, explained, and never also a planted conflict", () => {
  const key = ({ a, b }) => [a, b].map((side) => `${side.doc}|${side.quote}`).sort().join("\n");
  const planted = new Set(conflicts.map(key));
  assert.deepEqual(duplicates([...conflicts, ...nearMisses].map((pair) => pair.id)), []);
  for (const pair of nearMisses) {
    assert.notEqual(pair.a.doc, pair.b.doc, pair.id);
    assert.ok(pair.why, pair.id);
    assertQuote(pair.a, pair.id);
    assertQuote(pair.b, pair.id);
    assert.ok(!planted.has(key(pair)), `${pair.id} is also a conflict`);
  }
});

test("each persona gets four suggestions, and some are shared", () => {
  assert.deepEqual(Object.keys(suggestions), PERSONAS);
  for (const key of PERSONAS) {
    assert.equal(suggestions[key].length, 4);
    assert.ok(suggestions[key].every((s) => s.question && s.hint));
    assert.deepEqual(suggestionsFor(key), suggestions[key]);
    assert.deepEqual(suggestionsFor({ personaKey: key }), suggestions[key]);
  }
  const everywhere = suggestions.intern.filter(({ question }) =>
    PERSONAS.every((key) => suggestions[key].some((s) => s.question === question)),
  );
  assert.ok(everywhere.length >= 2);
  for (const who of [null, undefined, {}, { personaKey: null }, "nobody", "constructor"]) assert.deepEqual(suggestionsFor(who), []);
});

test("nothing in the corpus looks like a real address, number or credential", () => {
  for (const doc of documents) {
    for (const [, domain] of doc.text.matchAll(/[\w.+-]+@([\w-]+\.[\w.-]*\w)/g)) assert.equal(domain, company.domain, doc.id);
    assert.doesNotMatch(doc.text, /https?:\/\/|\bwww\./, doc.id);
    assert.doesNotMatch(doc.text, /\+?\d{3}[ .-]\d{3}[ .-]\d{4}/, `${doc.id}: phone number`);
    assert.doesNotMatch(doc.text, /xox[a-z]-|AIza|sk-[a-z0-9]{8}|-----BEGIN|password is/i, doc.id);
    assert.doesNotMatch(doc.text, /[\u2013\u2014\u2018\u2019\u201c\u201d]/, `${doc.id}: typographic characters break exact quotes`);
  }
});
