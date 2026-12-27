// What each person may see, worked out from the corpus manifest and not from
// the app's own permission code, so these tests can catch a mistake in it.
import { loadCorpus } from "../../backend/eval/loadCorpus.js";

const { documents, personas } = loadCorpus();

export const API = "http://127.0.0.1:3911/api";

export function documentsFor(personaKey) {
  const person = personas.find((p) => p.key === personaKey);
  const principals = new Set([`user:${person.email}`, "domain:brightpine.example", ...person.memberships]);
  return documents.filter((d) => d.access.some((principal) => principals.has(principal)));
}

export function hiddenFrom(personaKey) {
  const visible = new Set(documentsFor(personaKey));
  return documents.filter((d) => !visible.has(d));
}
