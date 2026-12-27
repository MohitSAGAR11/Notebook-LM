const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
// A single newline is a line wrap, unless the next line is a list item, quote or table row.
const LINE_WRAP = /\n(?!\s*(?:[-*+•|>]|\d+[.)]\s|\n))(?<!\n\n)/g;
const LEADING_MARK = /^(?:[-*+•>|…]|\d+[.)]\s)\s*/;
const SPEAKER = /^[^:\n]{1,60} \(\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\):\s*/; // see connectors/slack/renderThread.js
const SPEAKER_LINE = /\n(?=[^:\n]{1,60} \(\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\):)/;

// Version stamps and dates of issue differ between any two documents, and the
// contradiction model takes every such difference for a disagreement.
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_WORDS = new RegExp(
  [
    String.raw`\b\d{1,2}:\d{2}\b`,
    String.raw`\b\d{1,2}\s+${MONTH}\b`,
    String.raw`\b${MONTH}\s+\d{1,4}\b`,
    String.raw`\b(?:19|20)\d{2}\b`,
    String.raw`\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b`,
    String.raw`\bversion\s+\d+\b`,
  ].join("|"),
  "gi",
);
const MIN_WORDS = 3;

const countWords = (text) => (text.match(/[\p{L}\p{N}$€£%]+/gu) ?? []).length;

/**
 * Sentences that could hold a claim, copied word for word from the text so the
 * interface can highlight them in place.
 * @param {string} text @returns {string[]}
 */
export function splitSentences(text) {
  return text
    .split(SPEAKER_LINE)
    .flatMap((part) => sentencesIn(part.replace(SPEAKER, "")))
    .filter((sentence) => countWords(sentence.replace(DATE_WORDS, " ")) >= MIN_WORDS);
}

function sentencesIn(text) {
  const unwrapped = text.replace(LINE_WRAP, " "); // same length, so offsets still fit
  return [...segmenter.segment(unwrapped)].map(({ index, segment }) =>
    text.slice(index, index + segment.length).trim().replace(LEADING_MARK, ""),
  );
}
