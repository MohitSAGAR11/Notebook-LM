/**
 * The `fields` parameter: "files(id,capabilities(canShare)),nextPageToken".
 * The real API leaves out whatever wasn't asked for, so a forgotten field must
 * go missing here too.
 */
export function parseMask(mask) {
  let position = 0;
  const parseList = () => {
    const fields = {};
    while (position < mask.length && mask[position] !== ")") {
      const name = /^\w+/.exec(mask.slice(position))?.[0];
      if (!name) throw new Error(`bad field mask at ${position}: ${mask}`);
      position += name.length;
      fields[name] = true;
      if (mask[position] === "(") {
        position += 1;
        fields[name] = parseList();
        position += 1;
      }
      if (mask[position] === ",") position += 1;
    }
    return fields;
  };
  return parseList();
}

export function applyMask(value, mask) {
  if (mask === true || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => applyMask(item, mask));
  const entries = Object.entries(mask).filter(([name]) => value[name] !== undefined);
  return Object.fromEntries(entries.map(([name, inner]) => [name, applyMask(value[name], inner)]));
}
