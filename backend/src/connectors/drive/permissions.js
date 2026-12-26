import { normalizeEmail } from "../../auth/principals.js";

/**
 * Turns Google Drive permissions into our access. When in doubt, a grant is
 * dropped: hiding a file from someone is a nuisance, showing it is a leak.
 *
 * @typedef {{ principals: string[], status: "ok" | "unreadable", note: string | null }} Access
 */

// An allow-list, so a role Google adds later grants nothing until it is understood.
const READING_ROLES = new Set(["owner", "organizer", "fileOrganizer", "writer", "commenter", "reader"]);

export const UNREADABLE_NOTE =
  "Google Drive didn't show who can open this file, so only admins can see it here. " +
  "Give the app's Google account the Editor role on the folder.";

/** @param {string} note @returns {Access} */
export const unreadableAccess = (note = UNREADABLE_NOTE) => ({ status: "unreadable", principals: [], note });

/**
 * @param {unknown} permissions the file's `permissions`; missing when the app isn't allowed to read them
 * @param {{ now: Date, knownGroups?: Set<string>, ownEmail?: string }} options
 *   knownGroups: "group:" principals whose members we have; ownEmail: the app's own account, left out of the list
 * @returns {Access}
 */
export function mapPermissions(permissions, { now, knownGroups = new Set(), ownEmail }) {
  // Every file has at least an owner or a member, so an empty list is an answer we can't trust.
  if (!Array.isArray(permissions) || permissions.length === 0) return unreadableAccess();

  const found = permissions
    .filter((permission) => isActive(permission, now))
    .map(toPrincipal)
    .filter((principal) => principal !== null && principal !== `user:${normalizeEmail(ownEmail)}`);
  const unknownGroups = [...new Set(found)].filter((p) => p.startsWith("group:") && !knownGroups.has(p)).sort();
  // Nobody can match a group we can't look inside, so admins get the file too:
  // otherwise it could sit here with no one able to notice.
  const principals = [...new Set([...found, ...(unknownGroups.length > 0 ? ["admin"] : [])])].sort();
  return { status: "ok", principals, note: groupNote(unknownGroups) };
}

function isActive(permission, now) {
  if (!permission || permission.deleted) return false;
  if (permission.view) return false; // sees the folder's name or a published copy, not the file
  if (!READING_ROLES.has(permission.role)) return false;
  if (!permission.expirationTime) return true;
  return Date.parse(permission.expirationTime) > now.getTime(); // false for a date that can't be read
}

function toPrincipal({ type, emailAddress, domain, allowFileDiscovery }) {
  const email = normalizeEmail(emailAddress);
  if (type === "user") return email && `user:${email}`;
  if (type === "group") return email && `group:${email}`;
  // Without discovery only people holding the link can open the file, so search must not reveal it.
  if (allowFileDiscovery !== true) return null;
  if (type === "anyone") return "anyone";
  if (type === "domain" && domain) return `domain:${domain.trim().toLowerCase()}`;
  return null;
}

function groupNote(unknownGroups) {
  if (unknownGroups.length === 0) return null;
  const names = unknownGroups.map((principal) => principal.slice("group:".length)).join(", ");
  const groups = unknownGroups.length === 1 ? "a Google Group" : "Google Groups";
  return `Shared with ${groups} (${names}). This app can't see who is in a group, so only admins and people the file is shared with by name can find it here.`;
}

/** What both have in common. Used while new sharing is known but the new content isn't stored yet. */
export function narrowestAccess(before, after) {
  if (after.status === "unreadable") return after;
  if (before.status === "unreadable") return before;
  const kept = new Set(before.principals);
  return { ...after, principals: after.principals.filter((principal) => kept.has(principal)) };
}

export function sameAccess(a, b) {
  if (a.status !== b.status || (a.note ?? null) !== (b.note ?? null)) return false;
  if (a.status === "unreadable") return true; // stored as "admin", whatever the list says
  return [...a.principals].sort().join("\n") === [...b.principals].sort().join("\n");
}
