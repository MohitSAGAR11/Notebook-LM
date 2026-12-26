import { normalizeEmail } from "../auth/principals.js";

const WIDEST_FIRST = ["anyone", "domain", "group", "slack-channel", "user", "admin"];
const MAX_ACRONYM = 2; // "hr" and "it" read as HR and IT

const kindOf = (principal) => principal.split(":")[0];
const valueOf = (principal) => principal.slice(principal.indexOf(":") + 1);

/** @param {string | null} ownerEmail @param {{ user: { email: string } }} reader */
export const isOwnedBy = (ownerEmail, { user }) => {
  const owner = normalizeEmail(ownerEmail);
  return owner !== null && owner === user.email;
};

/** The owner and admins may see how a document is shared; other readers may not. */
export const canSeeSharing = (ownerEmail, reader) =>
  isOwnedBy(ownerEmail, reader) || reader.principals.includes("admin");

/**
 * Who can see a document, in plain words. The rule: the owner and admins get
 * every grant. Anyone else gets only the grants they hold themselves, which
 * answers "why can I see this?" without naming the other people or groups, or
 * hinting that there are any.
 *
 * @param {{ grants: string[], ownerEmail: string | null, channelName?: string }} document
 * @param {{ user: { email: string }, principals: string[] }} reader
 * @returns {{ principal: string, label: string }[]}
 */
export function describeAccess({ grants, ownerEmail, channelName }, reader) {
  const seesAll = canSeeSharing(ownerEmail, reader);
  const shown = seesAll ? grants : grants.filter((principal) => reader.principals.includes(principal));
  const isOnlyMine = seesAll && grants.length === 1;
  return [...shown].sort(byWidth).map((principal) => ({
    principal,
    label: labelFor(principal, { email: reader.user.email, isOnlyMine, channelName }),
  }));
}

function byWidth(a, b) {
  return WIDEST_FIRST.indexOf(kindOf(a)) - WIDEST_FIRST.indexOf(kindOf(b)) || a.localeCompare(b);
}

function labelFor(principal, { email, isOnlyMine, channelName }) {
  const value = valueOf(principal);
  switch (kindOf(principal)) {
    case "anyone":
      return "Anyone who signs in";
    case "admin":
      return "Admins only";
    case "domain":
      return `Everyone at ${value}`;
    case "group":
      return `${groupName(value)} group`;
    case "slack-channel":
      return channelName ? `Members of #${channelName}` : "Members of a Slack channel";
    default:
      if (value !== email) return value;
      return isOnlyMine ? "Only you" : "You";
  }
}

/** "all-staff@x.com" -> "All staff" */
function groupName(address) {
  const words = address.split("@")[0].replace(/[-_.]+/g, " ").trim();
  if (words.length <= MAX_ACRONYM) return words.toUpperCase();
  return words[0].toUpperCase() + words.slice(1);
}
