import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTENSIONS, extractSections } from "../../src/ingest/extract.js";
import { MAX_CHARACTERS } from "../../src/ingest/limits.js";
import { makePdf } from "./pdf-fixture.js";

const extract = (content, fileName, mimeType) =>
  extractSections({ buffer: Buffer.from(content), fileName, mimeType });
const refuses = (promise, pattern) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.name, "HttpError");
    assert.equal(err.status, 400);
    assert.match(err.message, pattern);
    return true;
  });

test("a PDF becomes one section per page, with page numbers and paragraphs", async () => {
  const pdf = makePdf([
    ["Leave policy", "", "Everyone gets 25 days", "of paid leave a year.", "", "Ask your manager first."],
    ["Carry over (max 5) days."],
  ]);
  const sections = await extractSections({ buffer: pdf, fileName: "leave.pdf", mimeType: "application/pdf" });
  assert.deepEqual(sections, [
    { heading: null, page: 1, text: "Leave policy\n\nEveryone gets 25 days\nof paid leave a year.\n\nAsk your manager first." },
    { heading: null, page: 2, text: "Carry over (max 5) days." },
  ]);
  assert.ok(pdf.length > 0, "the caller's buffer is still usable");
});

test("pages without text are skipped but page numbers stay right", async () => {
  const sections = await extractSections({ buffer: makePdf([[], ["Second page."]]), fileName: "a.pdf", mimeType: "" });
  assert.deepEqual(sections, [{ heading: null, page: 2, text: "Second page." }]);
});

test("a scanned PDF, a locked PDF and a broken PDF each get their own message", async () => {
  await refuses(extract(makePdf([[], []]), "scan.pdf", "application/pdf"), /scan/i);
  await refuses(extract(makePdf([["Secret"]], { isLocked: true }), "locked.pdf", "application/pdf"), /password/i);
  await refuses(extract("this is not a pdf", "fake.pdf", "application/pdf"), /couldn't be read/i);
});

test("markdown is split on headings, and each keeps its parents", async () => {
  const sections = await extract(
    "Preface line.\n\n# Travel policy\n\n## Meals ##\nUp to $40 a day.\n\n### **Client dinners**\nAsk first.\n\n## Hotels {#hotels}\nUp to $180.\n",
    "travel.md",
    "text/markdown",
  );
  assert.deepEqual(sections, [
    { heading: null, page: null, text: "Preface line." },
    { heading: "Travel policy > Meals", page: null, text: "Up to $40 a day." },
    { heading: "Travel policy > Meals > Client dinners", page: null, text: "Ask first." },
    { heading: "Travel policy > Hotels", page: null, text: "Up to $180." },
  ]);
});

test("a heading with nothing under it and no children is kept as text", async () => {
  const sections = await extract("# Handbook\n\n## Office closed on Fridays\n\n## Hours\nNine to five.", "h.md", "");
  assert.deepEqual(sections, [
    { heading: "Handbook", page: null, text: "Office closed on Fridays" },
    { heading: "Handbook > Hours", page: null, text: "Nine to five." },
  ]);
});

test("a # inside a code block is not a heading", async () => {
  const sections = await extract("# Setup\n```sh\n# install\nnpm ci\n```\nDone.", "setup.md", "text/markdown");
  assert.equal(sections.length, 1);
  assert.equal(sections[0].text, "```sh\n# install\nnpm ci\n```\nDone.");
});

test("images embedded in exported documents are dropped", async () => {
  const image = `data:image/png;base64,${"iVBORw0KGgo".repeat(500)}`;
  const [only] = await extract(`# Plan\nSee ![chart][image1] below.\n\n[image1]: <${image}>`, "plan.md", "text/markdown");
  assert.equal(only.text, "See ![chart][image1] below.");
});

test("plain text is one section, and its # lines are not headings", async () => {
  assert.deepEqual(await extract("\uFEFFFirst.\n# not a heading\n", "a.txt", "text/plain"), [
    { heading: null, page: null, text: "First.\n# not a heading" },
  ]);
});

test("older text encodings are read correctly", async () => {
  const windows1252 = Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x4f, 0x4b, 0x94]);
  const utf16 = Buffer.from("\uFEFFCafé “OK”", "utf16le");
  for (const buffer of [windows1252, utf16]) {
    const [only] = await extractSections({ buffer, fileName: "a.txt", mimeType: "text/plain" });
    assert.equal(only.text, "Café “OK”");
  }
});

test("the type comes from the MIME type first, then the file name", async () => {
  const headings = async (fileName, mimeType) => (await extract("# Title\nBody.", fileName, mimeType))[0].heading;
  assert.equal(await headings("Handbook.pdf", "text/markdown"), "Title");
  assert.equal(await headings("README.MD", "application/octet-stream"), "Title");
  assert.equal(await headings("readme.md", "text/plain; charset=utf-8"), "Title");
  assert.equal(await headings("no-extension", "text/plain"), null);
  assert.deepEqual(EXTENSIONS, [".pdf", ".md", ".txt"]);
});

test("unsupported, empty and binary files are refused with a reason", async () => {
  await refuses(extract("PK\u0003\u0004", "sheet.xlsx", "application/vnd.ms-excel"), /PDF, Markdown/);
  await refuses(extract("hello", "noextension", undefined), /PDF, Markdown/);
  await refuses(extract("", "a.txt", "text/plain"), /empty/i);
  await refuses(extract(" \n\n ", "a.txt", "text/plain"), /empty/i);
  await refuses(extract("", "a.pdf", "application/pdf"), /empty/i);
  await refuses(extract("GIF\u0000\u0001\u0000\u0002", "renamed.txt", "text/plain"), /isn't a text file/i);
});

test("a file with too much text is refused, whatever its type", async () => {
  const text = "word ".repeat(300);
  const files = { "a.txt": text, "a.md": `# Title\n${text}`, "a.pdf": makePdf(Array.from({ length: 30 }, () => ["word ".repeat(10)])) };
  for (const [fileName, content] of Object.entries(files)) {
    const read = (maxCharacters) => extractSections({ buffer: Buffer.from(content), fileName, maxCharacters });
    await assert.rejects(read(1000), { name: "HttpError", status: 422, message: /more text than this server can read/ });
    assert.ok((await read(2000)).length > 0, fileName);
  }
});

test("a file of a million tiny headings is refused before it is split up", async () => {
  const buffer = Buffer.from("# a\nb\n".repeat(1_600_000)); // split first, this needed 1.5 GB of memory
  const startMemory = process.memoryUsage().heapUsed;
  await assert.rejects(extractSections({ buffer, fileName: "a.md" }), { status: 422 });
  const usedMb = (process.memoryUsage().heapUsed - startMemory) / 1024 / 1024;
  assert.ok(usedMb < 100, `used ${Math.round(usedMb)} MB`);
});

test("embedded images don't count towards the text limit", async () => {
  const image = `data:image/png;base64,${"iVBORw0KGgo".repeat(MAX_CHARACTERS / 10)}`;
  const buffer = Buffer.from(`See ![chart][image1] below.\n\n[image1]: <${image}>`);
  assert.equal((await extractSections({ buffer, fileName: "plan.md" }))[0].text, "See ![chart][image1] below.");
});
