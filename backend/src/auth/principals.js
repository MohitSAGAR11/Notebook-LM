/**
 * Who a person is, as a list of principals. Every permission decision compares
 * this list with document_acl. It is worked out from the database on every
 * request and never read from a token, so revoking access is immediate.
 *
 *   user:a@x.com          the person
 *   domain:x.com          verified Google Workspace domain, or one in COMPANY_DOMAINS
 *   group:hr@x.com        membership recorded by a source
 *   slack-channel:T1/C123 membership recorded by a source
 *   anyone                public files; real accounts only, never demo personas
 *   admin                 files whose permissions could not be read
 */

/** @returns {string | null} lower-cased email, or null when it isn't one */
export function normalizeEmail(raw) {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

export const isAdminEmail = (config, email) => config.adminEmails.includes(email);

/**
 * @param {{ db: import("../db/client.js").Queryable, config: any }} ctx
 * @param {string} rawEmail must already be verified by Google, Slack or the demo seed
 * @returns {Promise<string[]>} empty when the email is unusable, which matches nothing
 */
export async function principalsForEmail({ db, config }, rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return [];

  const [{ rows: users }, { rows: memberships }] = await Promise.all([
    db.query("select hosted_domain, persona_key from users where email = $1", [email]),
    db.query("select distinct principal from principal_members where member_email = $1", [email]),
  ]);
  const user = users[0];
  const isPersona = Boolean(user?.persona_key);
  const domain = email.split("@")[1];
  // An address alone doesn't prove Workspace membership: anyone can open a
  // consumer Google account with a company address.
  const isDomainMember = isPersona || user?.hosted_domain === domain || config.companyDomains.includes(domain);

  return [
    `user:${email}`,
    ...memberships.map((row) => row.principal),
    ...(isDomainMember ? [`domain:${domain}`] : []),
    ...(isPersona ? [] : ["anyone"]),
    ...(!isPersona && isAdminEmail(config, email) ? ["admin"] : []),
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
