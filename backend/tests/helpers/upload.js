import { sha256 } from "../../src/ingest/chunker.js";
import { createUploadParser } from "../../src/documents/parseUpload.js";
import { cutSections, hashPassages, roomFor, textToEmbed } from "../../src/shared/passages.js";
import { readTextFile } from "../../src/shared/textFile.js";
import { packUpload } from "../../src/shared/uploadFormat.js";
import { fakeEmbed } from "./fakes.js";

export const BINARY = Object.freeze({ "content-type": "application/octet-stream" });

/** The passages the site would make of a text or Markdown file. */
export function passagesOf(name, content) {
  const options = { isMarkdown: name.endsWith(".md"), maxCharacters: Infinity };
  return cutSections(readTextFile(new TextEncoder().encode(content), options), sha256);
}

/** The vectors the site would make, one after the other. @param {{ heading: string | null, text: string }[]} passages */
export const vectorsOf = (passages) => Float32Array.from(passages.flatMap((passage) => fakeEmbed(textToEmbed(passage))));

/** The body of an upload, from parts that a test can get wrong on purpose. */
export function packed({ name = "a.txt", bytes = 100, passages, vectors = null }) {
  const rows = passages.map(({ heading = null, page = null, text }) => [heading, page, text]);
  return new Blob(packUpload({ name, bytes, passages: rows }, vectors));
}

/** What the server makes of an upload, for tests that store one without a request. */
export async function parsedFile(name, content) {
  const form = packed({ name, bytes: content.length, passages: passagesOf(name, content) });
  const parser = createUploadParser();
  parser.add(new Uint8Array(await form.arrayBuffer()));
  return parser.end();
}

/** What the site asks before it sends a file. */
export function checkOf(name, content) {
  const passages = passagesOf(name, content);
  return { name, passages: passages.length, room: roomFor(passages), contentHash: hashPassages(passages, sha256) };
}

/**
 * Upload a text or Markdown file the way the site does.
 * @param {{ withVectors?: boolean, headers?: Record<string, string>, signal?: AbortSignal }} [options] `withVectors` like the site with a long file
 */
export function sendFile(app, token, name, content, { withVectors = false, headers = {}, signal } = {}) {
  const passages = passagesOf(name, content);
  const vectors = withVectors ? vectorsOf(passages) : null;
  const form = packed({ name, bytes: content.length, passages, vectors });
  return app.call("/documents", { method: "POST", token, form, headers: { ...BINARY, ...headers }, signal });
}
