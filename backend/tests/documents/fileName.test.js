import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanFileName, extensionOf } from "../../src/documents/fileName.js";

test("ordinary names, in any language, stay as they are", () => {
  for (const name of ["Leave policy 2026.pdf", "Überstunden & Löhne.md", "休暇規程.txt", "50%.pdf", ".pdf notes.txt"]) {
    assert.equal(cleanFileName(name), name);
  }
});

test("paths, control characters and invisible direction marks are removed", () => {
  const cases = {
    "C:\\Users\\ada\\secret\\plan.pdf": "plan.pdf",
    "../../etc/notes.txt": "notes.txt",
    "a\u0000b\r\nc.md": "ab c.md",
    "invoice\u202Efdp.txt": "invoicefdp.txt",
    "zero\u200Bwidth\uFEFF.pdf": "zerowidth.pdf",
    "  too   many \t spaces .pdf ": "too many spaces .pdf",
  };
  for (const [raw, clean] of Object.entries(cases)) assert.equal(cleanFileName(raw), clean);
});

test("a long name is cut without losing its extension or splitting a character", () => {
  const name = cleanFileName(`${"😀".repeat(500)}.pdf`);
  assert.equal([...name].length, 120);
  assert.ok(name.endsWith("….pdf"));
  assert.ok(!name.includes("\uFFFD"));
});

test("a name with nothing left gets a plain one", () => {
  for (const raw of ["", "   ", "\u202E", undefined, ".."]) assert.equal(cleanFileName(raw), "Untitled");
});

test("the extension is read from the cleaned name", () => {
  assert.equal(extensionOf(cleanFileName("Report.PDF")), ".pdf");
  assert.equal(extensionOf(cleanFileName("report.pdf.exe")), ".exe");
  assert.equal(extensionOf(cleanFileName("report.pdf/evil")), "");
});
