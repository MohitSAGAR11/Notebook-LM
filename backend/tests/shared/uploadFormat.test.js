import assert from "node:assert/strict";
import { test } from "node:test";
import { VECTOR_LENGTH } from "../../src/shared/searchModel.js";
import { createUnpacker, packUpload } from "../../src/shared/uploadFormat.js";
import { unpacked } from "./unpacked.js";

const join = async (parts) => new Uint8Array(await new Blob(parts).arrayBuffer());
const vectorsFor = (count) => Float32Array.from({ length: count * VECTOR_LENGTH }, (_, i) => i / 7);
const upload = { name: "Größe 本.pdf", bytes: 12, passages: [[null, 1, "Eins.\nZwei."], ["A > B", null, "Drei 🐢."]] };
const { passages, ...file } = upload;

test("what is packed comes out the same, with and without vectors", async () => {
  const vectors = vectorsFor(2);
  assert.deepEqual(unpacked(await join(packUpload(upload, vectors))), { lines: [file, ...passages], vectors });
  assert.deepEqual(unpacked(await join(packUpload(upload))), { lines: [file, ...passages], vectors: null });
});

test("it doesn't matter in what pieces the bytes arrive", async () => {
  const bytes = await join(packUpload(upload, vectorsFor(2)));
  for (const size of [1, 3, 7, 64, 1000]) {
    assert.deepEqual(unpacked(bytes, size), { lines: [file, ...passages], vectors: vectorsFor(2) }, `pieces of ${size}`);
  }
  assert.deepEqual(unpacked(Buffer.from(bytes), 5).vectors, vectorsFor(2), "Node's own kind of bytes");
});

test("each line is handed over as soon as it is complete, so a bad one ends the reading there", async () => {
  const bytes = await join(packUpload({ ...file, passages: [[null, 1, "Good."], "bad", [null, 2, "Never read."]] }));
  const seen = [];
  const unpacker = createUnpacker((line) => {
    seen.push(line);
    if (line === "bad") throw new Error("Not like this");
  });
  assert.throws(() => unpacker.add(bytes), /Not like this/);
  assert.deepEqual(seen, [file, [null, 1, "Good."], "bad"]);
});

test("bytes that aren't an upload are refused", async () => {
  const packed = await join(packUpload(upload, vectorsFor(2)));
  const withText = async (text) => {
    const bytes = new TextEncoder().encode(text);
    return join([Uint8Array.of(bytes.length & 255, (bytes.length >> 8) & 255, bytes.length >> 16, 0), bytes]);
  };
  const broken = {
    nothing: new Uint8Array(0),
    "too short": new Uint8Array([1, 0, 0]),
    "no text": new Uint8Array([0, 0, 0, 0]),
    "vectors without text": new Uint8Array([0, 0, 0, 0, 1]),
    "a length beyond the end": new Uint8Array([255, 255, 255, 255, 123, 125]),
    "not JSON": await withText("{{"),
    "not JSON further down": await withText('{"name":"a.txt"}\n[1'),
    "a line that would unpack to far more than it is": await withText(`{}\n[${"[],".repeat(30_000)}[]]`),
    "cut off in a number": packed.subarray(0, packed.length - 2),
    "a vector short": packed.subarray(0, packed.length - VECTOR_LENGTH * 4),
    "a vector too many": await join([packed, vectorsFor(1)]),
  };
  for (const [name, bytes] of Object.entries(broken)) {
    for (const size of [2, 100_000]) assert.throws(() => unpacked(bytes, size), { name: "UploadFormatError" }, `${name}, in pieces of ${size}`);
  }
});
