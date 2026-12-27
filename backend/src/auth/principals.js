/**
 * Who a person is, as a list of principals. Every permission decision compares
 * this list with document_acl. It is worked out from the database on every
 * request and never read from a token, so revoking access is immediate.
 *
 *   user:a@x.com          the person
 *   domain:x.com          verified Google Workspace domain, or one in COMPANY_DOMAINS
 *   group:hr@x.com        membership recorded by a source
 *   slack-channel:T1/C123 membership recorded by a source
 *   anyone                public files; real accounts only, never demo personas or guests
 *   admin                 files whose permissions could not be read
 */

const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const GMAIL_DOMAINS = ["gmail.com", "googlemail.com"];

/** Guests get a made-up address here. `.invalid` is reserved, so nobody can own one (RFC 2606). */
export const GUEST_DOMAIN = "guest.invalid";
export const isGuestAddress = (email) => String(email).endsWith(`@${GUEST_DOMAIN}`);
/** SQL condition: the address in `column` belongs to a guest. */
export const isGuestColumn = (column) => `coalesce(${column}, '') like '%@${GUEST_DOMAIN}'`;

/** @returns {string | null} lower-cased email, or null when it isn't one */
export function normalizeEmail(raw) {
  const email = typeof raw === "string" ? raw.trim() : "";
  // Checked before lower-casing: some non-ASCII letters lower-case into ASCII
  // ones (the Kelvin sign becomes "k"), which would match another person.
  if (!PRINTABLE_ASCII.test(email)) return null;
  return /^[^@]+@[^@]+$/.test(email) ? email.toLowerCase() : null;
}

/** Google guarantees who holds an address only for Gmail and Workspace accounts. */
function isVouchedByGoogle(email, hostedDomain) {
  const domain = email.split("@")[1];
  return GMAIL_DOMAINS.includes(domain) || hostedDomain === domain;
}

/** @param {{ email: string, hostedDomain?: string | null }} person */
export const isAdmin = (config, { email, hostedDomain }) =>
  config.adminEmails.includes(email) && isVouchedByGoogle(email, hostedDomain);

/**
 * Someone the company doesn't know: a demo persona, a guest, or a stranger with
 * a Google account. Visitors get the same answers but share a smaller part of the free
 * language model quota.
 */
export const isVisitor = (config, { email, isDemo, isGuest, isAdmin: isAnAdmin }) =>
  Boolean(isDemo || isGuest) || !(isAnAdmin || config.companyDomains.includes(String(email).split("@").at(-1)));

/**
 * @param {{ db: import("../db/client.js").Queryable, config: any }} ctx
 * @param {string} rawEmail must already be verified by Google, Slack or the demo seed
 * @returns {Promise<string[]>} empty when the email is unusable, which matches nothing
 */
export async function principalsForEmail({ db, config }, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return [];
  if (isGuestAddress(email)) return [`user:${email}`]; // their own files and nothing else, not even `anyone`

  const [{ rows: users }, { rows: memberships }] = await Promise.all([
    db.query("select hosted_domain, persona_key from users where email = $1", [email]),
    db.query("select distinct principal from principal_members where member_email = $1", [email]),
  ]);
  return principalsFrom(config, email, users[0], memberships.map((row) => row.principal));
}

/**
 * principalsForEmail for an account that is already read, without asking the database again.
 * @param {{ db: import("../db/client.js").Queryable, config: any }} ctx
 * @param {object} account a users row with its `memberships`, as findUserById returns it
 */
export async function principalsForAccount(ctx, account) {
  const email = normalizeEmail(account.email);
  // Stored addresses are already normal. Any other was not the one the memberships were read for.
  if (email !== account.email) return principalsForEmail(ctx, account.email);
  if (isGuestAddress(email)) return [`user:${email}`];
  return principalsFrom(ctx.config, email, account, account.memberships);
}

/** The one place a person's principals are put together from what the database says about their address. */
function principalsFrom(config, email, user, memberships) {
  const isPersona = Boolean(user?.persona_key);
  const domain = email.split("@")[1];
  // An address alone doesn't prove Workspace membership: anyone can open a
  // consumer Google account with a company address.
  const isDomainMember = isPersona || user?.hosted_domain === domain || config.companyDomains.includes(domain);

  return [
    `user:${email}`,
    ...memberships,
    ...(isDomainMember ? [`domain:${domain}`] : []),
    ...(isPersona ? [] : ["anyone"]),
    ...(!isPersona && isAdmin(config, { email, hostedDomain: user?.hosted_domain }) ? ["admin"] : []),
  ];
}

/**
 * SQL condition: the document alias is visible to the principals in `param`.
 * The one definition of "can see this document"; reuse it in every query.
 * @param {string} alias documents table alias, e.g. "d"
 * @param {string} param placeholder holding a text[], e.g. "$1"
 */
export const visibleTo = (alias, param) =>
  `exists (select 1 from document_acl acl where acl.document_id = ${alias}.id and acl.principal = any(${param}::text[]))`;

/** Guard for every reader: a missing list is a bug, not "no filter". */
export function assertPrincipals(principals) {
  if (!Array.isArray(principals) || principals.length === 0 || principals.some((p) => typeof p !== "string" || !p)) {
    throw new Error("Refusing to read documents without a list of principals.");
  }
  return principals;
}
