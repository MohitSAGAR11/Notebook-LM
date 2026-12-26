import assert from "node:assert/strict";
import { test } from "node:test";
import { splitSentences } from "../../src/conflicts/sentences.js";

test("sentences are returned word for word", () => {
  const text = "Hotels are capped at $180.50 per night. Meals are\nextra for staff.\n\n- Book two weeks ahead of travel";
  const sentences = splitSentences(text);
  assert.ok(sentences.includes("Hotels are capped at $180.50 per night."));
  assert.ok(sentences.includes("Book two weeks ahead of travel"));
  for (const sentence of sentences) assert.ok(text.includes(sentence), sentence);
});

test("fragments too short to hold a claim are left out", () => {
  assert.deepEqual(splitSentences("Overview.\n\nN/A.\n\nStaff may work remotely twice a week."), [
    "Staff may work remotely twice a week.",
  ]);
});

test("dates and version stamps are not claims, but a sentence with a date in it is", () => {
  const text = "Version 3, November 2024.\n\nThursday 18 February 2027, 13:00.\n\nEffective 1 January 2026.\n\nThe office closes at noon on 23 December.";
  assert.deepEqual(splitSentences(text), ["The office closes at noon on 23 December."]);
});

test("an amount is part of a claim, not a stamp", () => {
  assert.deepEqual(splitSentences("Meals: $55 a day"), ["Meals: $55 a day"]);
});

test("who said it in a Slack thread is not part of the claim", () => {
  const text = "Felix Varga (2026-12-14 09:41 UTC): The parcel carrier collects at 15:30.\nAna (2026-12-14 09:50 UTC): Seen this.";
  assert.deepEqual(splitSentences(text), ["The parcel carrier collects at 15:30."]);
});

test("ordinary words that start like a month are kept", () => {
  assert.deepEqual(splitSentences("Market decisions separate.\n\nJunior marketers decide."), [
    "Market decisions separate.",
    "Junior marketers decide.",
  ]);
});
