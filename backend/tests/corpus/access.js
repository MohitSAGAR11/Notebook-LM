/**
 * Who sees what, worked out from the manifest alone. On purpose this doesn't
 * use the app's permission code: a label must not depend on what it tests.
 */
const principalsOf = ({ email, memberships }) => [`user:${email}`, `domain:${email.split("@")[1]}`, ...memberships];

export const canSee = (person, document) => document.access.some((p) => principalsOf(person).includes(p));

/** @returns {string[]} keys of the personas who can see none of these documents */
export const blindTo = (personas, documents) =>
  personas.filter((persona) => !documents.some((doc) => canSee(persona, doc))).map((persona) => persona.key);
