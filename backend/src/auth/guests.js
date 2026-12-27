import { randomUUID } from "node:crypto";
import { deleteUploads } from "../documents/ownership.js";
import { GUEST_DOMAIN, isGuestColumn } from "./principals.js";

/**
 * People who try the site with their own file and no account. Each visit is a
 * user row of its own with a made-up address, so the ordinary permission checks
 * keep guests apart. A day later the row and its files are deleted.
 */
export const GUEST_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** @returns {Promise<object>} the users row */
export async function createGuest({ db, now }) {
  const expiresAt = new Date(now().getTime() + GUEST_HOURS * HOUR_MS);
  const { rows } = await db.query(
    "insert into users (email, name, guest_expires_at, last_seen_at) values ($1, 'Guest', $2, now()) returning *",
    [`guest-${randomUUID()}@${GUEST_DOMAIN}`, expiresAt],
  );
  return rows[0];
}

/** Checked on every request, so a visit ends on time even if the cleaning runs late. */
export function isVisitOver({ config, now }, row) {
  if (!row.guest_expires_at) return false;
  return !config.guestMode || new Date(row.guest_expires_at) <= now();
}

/** The visit is over: its files and account go now. @param {{ id: string }} user */
export async function deleteGuest({ db }, user) {
  await db.tx(async (tx) => {
    const { rows } = await tx.query("delete from users where id = $1 and guest_expires_at is not null returning email", [user.id]);
    if (rows[0]) await deleteUploads(tx, { ownerEmail: rows[0].email });
  });
}

/**
 * Delete every visit that is over, and any file whose guest is gone: an upload
 * that was still being read when they left is stored after them.
 * @returns {Promise<{ guests: number, files: number }>} how many were deleted
 */
export async function deleteExpiredGuests({ db, now }) {
  return db.tx(async (tx) => {
    const { rows: guests } = await tx.query("delete from users where guest_expires_at <= $1 returning id", [now()]);
    const { rows: files } = await tx.query(
      `delete from documents d using sources s
       where s.id = d.source_id and s.connector = 'upload' and ${isGuestColumn("d.owner_email")}
         and not exists (select 1 from users u where u.email = d.owner_email)
       returning d.id`,
    );
    return { guests: guests.length, files: files.length };
  });
}

/** A visit that starts from now on lasts the full time, so there is nothing to do before the first one ends. */
async function msUntilNextEnd({ db, now }) {
  const { rows } = await db.query("select min(guest_expires_at) as next from users where guest_expires_at is not null");
  if (!rows[0].next) return GUEST_HOURS * HOUR_MS;
  return Math.max(new Date(rows[0].next).getTime() - now().getTime(), MINUTE_MS);
}

/**
 * Clean now, and from then on whenever a visit ends. Looking more often would
 * only keep Neon's free compute awake.
 * @param {{ schedule?: typeof setTimeout }} [options] replaced in tests
 */
export function startGuestCleanup(ctx, { schedule = setTimeout } = {}) {
  const clean = async () => {
    let wait = HOUR_MS;
    try {
      const { guests, files } = await deleteExpiredGuests(ctx);
      if (guests + files > 0) console.log(`[guests] deleted ${guests} finished visits and ${files} files`);
      wait = await msUntilNextEnd(ctx);
    } catch (err) {
      console.error(`[guests] couldn't delete finished visits, trying again in an hour: ${err.message}`);
    }
    schedule(clean, wait).unref();
  };
  clean();
}
