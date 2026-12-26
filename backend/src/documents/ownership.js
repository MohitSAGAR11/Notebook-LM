/**
 * An upload belongs to an account, but permissions match on email. These keep
 * the two in step when an address changes hands (see auth/users.js).
 */

/** Move every upload, and the owner's own grant, to the owner's new address. */
export async function moveUploads(tx, { from, to }) {
  await tx.query(
    `update document_acl acl set principal = $2
     from documents d join sources s on s.id = d.source_id
     where acl.document_id = d.id and s.connector = 'upload' and d.owner_email = $3 and acl.principal = $1`,
    [`user:${from}`, `user:${to}`, from],
  );
  await tx.query(
    `update documents d set owner_email = $2
     from sources s where s.id = d.source_id and s.connector = 'upload' and d.owner_email = $1`,
    [from, to],
  );
}

/** @returns {Promise<number>} how many were deleted */
export async function deleteUploads(tx, { ownerEmail }) {
  const { rows } = await tx.query(
    `delete from documents d using sources s
     where s.id = d.source_id and s.connector = 'upload' and d.owner_email = $1 returning d.id`,
    [ownerEmail],
  );
  return rows.length;
}
