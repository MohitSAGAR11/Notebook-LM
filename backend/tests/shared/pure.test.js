import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const FOLDER = new URL("../../src/shared/", import.meta.url);

test("the files the browser runs too import nothing but each other", () => {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith(".js"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const source = readFileSync(new URL(name, FOLDER), "utf8").replace(/\/\*\*?[\s\S]*?\*\//g, ""); // types in comments don't count
    const imported = [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]);
    for (const path of imported) assert.match(path, /^\.\/[\w-]+\.js$/, `${name} imports ${path}`);
    assert.doesNotMatch(source, /\b(?:process|Buffer|require)\b[.(]/, `${name} uses something only Node has`);
  }
});
