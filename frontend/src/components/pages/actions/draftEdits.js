import { isOpen } from "./actionRules.js";

// Text typed into drafts but not saved, by action id. Only real changes are
// kept, so an empty object means there is nothing to lose.

export const hasEdits = (edits, action) => Object.hasOwn(edits, action.id);

export const textOf = (edits, action) => (hasEdits(edits, action) ? edits[action.id] : action.draft);

export const dropEdit = (edits, id) => Object.fromEntries(Object.entries(edits).filter(([key]) => key !== id));

export const keepEdit = (edits, action, text) =>
  text === action.draft ? dropEdit(edits, action.id) : { ...edits, [action.id]: text };

/** Forget text for drafts that were decided or removed: it can't be used any more. */
export function keepOpenOnly(edits, actions) {
  const open = new Set(actions.filter(isOpen).map((a) => a.id));
  const kept = Object.entries(edits).filter(([id]) => open.has(id));
  return kept.length === Object.keys(edits).length ? edits : Object.fromEntries(kept);
}
