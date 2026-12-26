/**
 * Pull a JSON value out of messy model output: strips code fences and prose,
 * then takes the first balanced {...} or [...] block that parses.
 * @param {unknown} text
 * @returns {any} the parsed value, or null when there is none
 */
export function safeParseJSON(text) {
  if (text === null || text === undefined) return null;
  if (typeof text === "object") return text; // already parsed
  if (typeof text !== "string") return null;

  const stripped = text
    .replace(/^\s*```(?:json)?/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const whole = tryParse(stripped);
  if (whole !== undefined) return whole;

  // Prose can hold brackets too ("see [the notes]: {...}"), so keep looking.
  for (const match of stripped.matchAll(/[{[]/g)) {
    const block = balancedBlock(stripped, match.index);
    const value = block === null ? undefined : tryParse(block);
    if (value !== undefined) return value;
  }
  console.warn(`[llm] reply holds no readable JSON (${stripped.length} characters)`);
  return null;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // not JSON; the caller tries the next candidate
  }
}

/** The block opening at `start`, ignoring brackets inside strings; null when it never closes. */
function balancedBlock(text, start) {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let isInString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (isInString) {
      if (ch === "\\") i += 1; // skip the escaped character
      else if (ch === '"') isInString = false;
      continue;
    }
    if (ch === '"') isInString = true;
    else if (ch === open) depth += 1;
    else if (ch === close) depth -= 1;
    if (depth === 0) return text.slice(start, i + 1);
  }
  return null;
}
