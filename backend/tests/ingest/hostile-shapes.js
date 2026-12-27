const CHARACTERS = 1_200_000;
const LONG_HEADING = 190; // just under the length at which a heading counts as a paragraph

const fill = (unit) => () => unit.repeat(Math.ceil(CHARACTERS / unit.length));
const line = (unit) => fill(`# a${unit.repeat(LONG_HEADING / unit.length)}b\n`);

/** Text that makes a careless pattern or loop scan the same characters again and again. */
export const HOSTILE_SHAPES = Object.freeze({
  "open brackets, one per line": fill("[\n"),
  // ^ also matches after these, so excluding \n alone from the label is not enough.
  "open brackets between carriage returns": fill("[\r"),
  "open brackets between line separators": fill("[\u2028"),
  "open brackets between paragraph separators": fill("[\u2029"),
  "open brackets on one line": fill("["),
  "unfinished link definitions": fill("[a]: "),
  "link definitions, one per line": fill("[a]:\n"),
  "link definitions with a gap": () => `[a]:${" ".repeat(CHARACTERS)}x`,
  "image definitions": fill("[a]: <data:\n"),
  "image prefixes": fill("data:image/"),
  "image headers without data": fill("data:image/png;base64,"),
  "one long image type": () => `data:image/${"a".repeat(CHARACTERS)}`,
  "only hashes": fill("#"),
  "a heading that is all spaces": () => `#${" ".repeat(CHARACTERS)}`,
  "tiny headings": fill("# a\n"),
  "tiny sections": fill("###### a\nb\n"),
  "headings full of spaces": line(" "),
  "headings full of open anchors": line("{#"),
  "headings full of closing hashes": line(" #"),
  "code fences": fill("```\n"),
  "only spaces": fill(" "),
  "only newlines": fill("\n"),
  "carriage returns": fill("\r"),
  "blank lines with spaces": fill("\n "),
  "a newline and one long gap": () => `a\n${" ".repeat(CHARACTERS)}b`,
  "one word": fill("a"),
  "one-letter words": fill("a "),
  "one-letter lines": fill("a\n"),
  "one-letter paragraphs": fill("a\n\n"),
  "one-character sentences": fill("。"),
  "unfinished abbreviations": fill("a. 1 "),
  "a full stop and no next sentence": () => `a.${" 1".repeat(CHARACTERS / 2)}`,
  "digits after newlines": fill("\n1"),
  "list items": fill("\n1) "),
  "line separators": fill("# a\u2028"),
  emoji: fill("\u{1F600}"),
});
