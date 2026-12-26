import { extname } from "node:path";

const MAX_LENGTH = 120;
const FALLBACK = "Untitled";

// Text-direction marks can make "fdp.exe" read as "exe.pdf". The joiners U+200C
// and U+200D stay: Hindi, Persian and some emoji need them.
const INVISIBLE = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** A file name from outside, made safe to show, store and quote. @param {string | undefined} raw */
export function cleanFileName(raw) {
  const name = String(raw ?? "")
    .split(/[\\/]/)
    .at(-1)
    .normalize("NFC")
    .replace(INVISIBLE, "") // first: JavaScript counts U+FEFF as a space
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
  return /^[.\u200C\u200D]*$/.test(name) ? FALLBACK : shorten(name);
}

export const extensionOf = (name) => extname(name).toLowerCase();

/** Cut by characters, not UTF-16 units, so an emoji is never split. */
function shorten(name) {
  const characters = [...name];
  if (characters.length <= MAX_LENGTH) return name;
  const ending = `…${extname(name)}`;
  return characters.slice(0, MAX_LENGTH - [...ending].length).join("") + ending;
}
