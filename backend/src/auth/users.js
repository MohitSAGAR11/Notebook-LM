import { deleteUploads, moveUploads } from "../documents/ownership.js";
import { forbidden, HttpError } from "../lib/errors.js";
import { isAdmin, normalizeEmail } from "./principals.js";

const SIGN_IN_LOCK = 728_117; // arbitrary, shared by every instance of this app
const PERSONA_ORDER = ["intern", "hr", "finance", "ceo"];

const EMAIL_TAKEN =
  "This email address already belongs to another account here. Ask an admin to remove the old account first.";

/** @returns the contract's `User`, safe to send to that person */
export function toPublicUser(config, row) {
  const isDemo = Boolean(row.persona_key);
  const guestUntil = row.guest_expires_at ?? null;
  return Object.freeze({
    id: row.id,
    email: row.email,
    name: row.name ?? row.email,
    pictureUrl: row.picture_url ?? null,
    isAdmin: !isDemo && isAdmin(config, { email: row.email, hostedDomain: row.hosted_domain }),
    isDemo,
    isGuest: guestUntil !== null,
    guestExpiresAt: guestUntil && new Date(guestUntil).toISOString(),
    personaKey: row.persona_key ?? null,
    title: row.persona_title ?? null,
    canUpload: !isDemo,
  });
}

export async function findUserById({ db }, id) {
  // With the memberships of their address, so that a request asks only once who someone is.
  const { rows } = await db.query(
    `select u.*, array(select distinct m.principal from principal_members m where m.member_email = u.email) as memberships
     from users u where u.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listPersonas({ db, config }) {
  if (!config.demoMode) return [];
  const { rows } = await db.query(
    `select persona_key as key, name, persona_title as title, email, persona_blurb as blurb
     from users where persona_key is not null
     order by array_position($1::text[], persona_key) nulls last, persona_key`,
    [PERSONA_ORDER],
  );
  return rows;
}

export async function findPersona({ db, config }, key) {
  if (!config.demoMode) return null;
  const { rows } = await db.query("select * from users where persona_key = $1", [key]);
  return rows[0] ?? null;
}

/**
 * Find or create the account for a Google identity. The `sub` claim is the
 * identity; an address can move between people, so it only ever links a row
 * that has no Google account yet.
 *
 *   known sub, same address      update the profile
 *   known sub, new address       move the account and its uploads to it
 *   new sub, free address        create the account
 *   new sub, address in use      refuse: this may be a different person
 *   a demo persona's address     refuse
 *
 * @param {{ db: import("../db/client.js").Db }} ctx
 * @param {{ sub: string, email: string, emailVerified: boolean, name?: string | null,
 *           picture?: string | null, hostedDomain?: string | null }} identity
 * @returns {Promise<object>} the users row
 */
export async function signInWithGoogle({ db }, identity) {
  const email = normalizeEmail(identity.email);
  if (!email || !identity.sub || identity.emailVerified !== true) {
    throw forbidden("Your Google account has no verified email address, so you can't sign in with it.");
  }
  return db.tx(async (tx) => {
    // One sign-in at a time, so two requests can't both find an address free.
    // The row lock makes a deletion and a sign-in wait for each other.
    await tx.query("select pg_advisory_xact_lock($1)", [SIGN_IN_LOCK]);
    const { rows } = await tx.query("select * from users where google_sub = $1 or email = $2 for update", [identity.sub, email]);
    const known = rows.find((row) => row.google_sub === identity.sub);
    const holder = rows.find((row) => row.email === email);
    assertAddressIsFree({ known, holder });

    const account = known ?? holder;
    if (!account) return createAccount(tx, { ...identity, email });
    if (account.email !== email) await moveUploads(tx, { from: account.email, to: email });
    return updateAccount(tx, account.id, { ...identity, email });
  });
}

/**
 * Someone deletes themselves: their questions, files and account go together,
 * and their drafts with the account. Never a demo persona, which visitors share.
 * The lock keeps a question that is being answered from being logged after this.
 * @param {{ db: import("../db/client.js").Db }} ctx
 * @param {{ id: string }} user
 */
export async function deleteAccount({ db }, { id }) {
  await db.tx(async (tx) => {
    const { rows } = await tx.query("select email from users where id = $1 and persona_key is null for update", [id]);
    if (!rows[0]) return;
    await tx.query("delete from query_log where user_id = $1", [id]);
    await deleteUploads(tx, { ownerEmail: rows[0].email, userId: id });
    await tx.query("delete from users where id = $1", [id]);
  });
}

function assertAddressIsFree({ known, holder }) {
  const isOwn = known && holder && known.id === holder.id;
  if (!holder || isOwn) return;
  const canLink = !known && !holder.google_sub && !holder.persona_key;
  if (!canLink) throw new HttpError(409, EMAIL_TAKEN, { code: "email_taken" });
}

const profile = (identity) => [
  identity.sub,
  identity.email,
  identity.name ?? null,
  identity.picture ?? null,
  identity.hostedDomain ?? null, // cleared when the claim is gone, which ends domain access
];

async function createAccount(tx, identity) {
  // Files left by a removed account belong to whoever held this address before.
  const removed = await deleteUploads(tx, { ownerEmail: identity.email });
  if (removed > 0) console.warn(`[auth] deleted ${removed} uploads left behind by a removed account`);
  const { rows } = await tx.query(
    `insert into users (google_sub, email, name, picture_url, hosted_domain, last_seen_at)
     values ($1, $2, $3, $4, $5, now()) returning *`,
    profile(identity),
  );
  return rows[0];
}

async function updateAccount(tx, id, identity) {
  const { rows } = await tx.query(
    `update users set google_sub = $1, email = $2, name = $3, picture_url = $4, hosted_domain = $5, last_seen_at = now()
     where id = $6 returning *`,
    [...profile(identity), id],
  );
  return rows[0];
}
