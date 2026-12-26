import { withLock } from "./locks.js";
import { channelPrincipal } from "./workspace.js";

/**
 * Make the stored members of a channel match Slack. Always re-reads the whole
 * list instead of applying one join or leave, so late or repeated events can't
 * leave it wrong. If the list can't be read nobody keeps access: fail closed.
 * @param {object} ctx
 * @param {object} workspace from openWorkspace
 * @param {string} channelId
 * @param {{ leftUserId?: string }} [options] someone Slack just told us has left
 * @returns {Promise<{ stored: number, withoutEmail: number }>}
 */
export function refreshMembers(ctx, workspace, channelId, { leftUserId } = {}) {
  const { source, client, directory, teamId } = workspace;
  const principal = channelPrincipal(teamId, channelId);
  // Reading and writing under one lock: a slower, older reading must not win.
  return withLock(`members:${source.id}:${channelId}`, async () => {
    let people;
    try {
      const ids = (await client.listMembers(channelId)).filter((id) => id !== leftUserId);
      people = [...(await directory.people(ids)).values()].filter((p) => !p.isBot && !p.isDeleted);
    } catch (err) {
      await removeMembers(ctx, source, principal);
      throw err;
    }
    const emails = [...new Set(people.map((p) => p.email).filter(Boolean))];
    await ctx.db.tx((tx) => replaceMembers(tx, source.id, principal, emails));
    return { stored: emails.length, withoutEmail: people.filter((p) => !p.email).length };
  });
}

async function replaceMembers(tx, sourceId, principal, emails) {
  await tx.query(
    "delete from principal_members where source_id = $1 and principal = $2 and member_email <> all($3::text[])",
    [sourceId, principal, emails],
  );
  await tx.query(
    `insert into principal_members (source_id, member_email, principal)
     select $1::uuid, unnest($3::text[]), $2 on conflict do nothing`,
    [sourceId, principal, emails],
  );
}

async function removeMembers(ctx, source, principal) {
  await ctx.db.query("delete from principal_members where source_id = $1 and principal = $2", [source.id, principal]);
}

/** Drop the members of every channel except these. With none, nobody can read this source. */
export async function keepOnlyChannels(ctx, source, principals) {
  await ctx.db.query("delete from principal_members where source_id = $1 and principal <> all($2::text[])", [
    source.id,
    principals,
  ]);
}
