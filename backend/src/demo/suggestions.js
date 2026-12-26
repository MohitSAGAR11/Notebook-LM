import { loadManifest } from "../../eval/loadCorpus.js";

let suggestions; // read once: every chat request asks for them

/**
 * Questions worth trying as one demo persona. Some are the same for everyone on
 * purpose, because the answer changes with who is asking.
 * @param {string | { personaKey?: string | null } | null | undefined} who a persona key, or the signed-in user
 * @returns {{ question: string, hint: string }[]} empty for real accounts
 */
export function suggestionsFor(who) {
  const key = typeof who === "string" ? who : who?.personaKey;
  if (!key) return [];
  suggestions ??= new Map(Object.entries(loadManifest().suggestions));
  return suggestions.get(key) ?? [];
}
