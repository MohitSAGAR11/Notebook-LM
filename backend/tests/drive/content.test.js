import assert from "node:assert/strict";
import { test } from "node:test";
import { readContent } from "../../src/connectors/drive/content.js";
import { badRequest, HttpError } from "../../src/lib/errors.js";

const PDF = { id: "f", name: "a.pdf", mimeType: "application/pdf", version: "1" };
const client = { downloadFile: async () => Buffer.from("%PDF") };
const refuse = (err) => ({ extract: async () => { throw err; } });
const tooSlow = refuse(new HttpError(422, "That PDF takes too long to read.", { code: "pdf_too_costly" }));

test("a PDF that was too slow is tried again at the next two syncs before its old text is dropped", async () => {
  await assert.rejects(readContent(client, PDF, tooSlow), /too long/);
  await assert.rejects(readContent(client, PDF, tooSlow), /too long/);
  assert.deepEqual(await readContent(client, PDF, tooSlow).then((c) => [c.sections, c.problem]), [[], "That PDF takes too long to read."]);
});

test("an edited file gets its tries back, and so does one that was read in between", async () => {
  const file = (version) => ({ ...PDF, id: "g", version: String(version) });
  await assert.rejects(readContent(client, file(1), tooSlow));
  await assert.rejects(readContent(client, file(1), tooSlow));
  await assert.rejects(readContent(client, file(2), tooSlow));
  await readContent(client, file(2), { extract: async () => [{ heading: null, page: 1, text: "Text." }] });
  await assert.rejects(readContent(client, file(2), tooSlow));
  await assert.rejects(readContent(client, file(2), tooSlow));
});

test("a file that can never be read is not tried again", async () => {
  const { problem } = await readContent(client, { ...PDF, id: "h" }, refuse(badRequest("That PDF is locked.")));
  assert.equal(problem, "That PDF is locked.");
});
