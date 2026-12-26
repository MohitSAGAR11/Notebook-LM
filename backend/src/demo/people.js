/**
 * The demo company's people. The domain is reserved, so no real account can
 * have one of these addresses and the seed may own every row that does.
 */

/**
 * @param {import("../db/client.js").Queryable} tx
 * @param {{ sourceId: string, corpus: { company: { domain: string }, personas: object[], staff: object[] } }} input
 */
export async function savePeople(tx, { sourceId, corpus }) {
  const { company, personas, staff } = corpus;
  const people = [
    ...personas.map((persona) => ({ ...persona, hostedDomain: null })),
    // Colleagues can't sign in. They need a domain so that the audience check
    // before a Slack reply knows they can read company-wide documents.
    ...staff.map((person) => ({ ...person, key: null, blurb: null, hostedDomain: company.domain })),
  ];
  await removeOthers(tx, company.domain, people);
  await saveUsers(tx, people);
  await saveMemberships(tx, sourceId, people);
}

async function removeOthers(tx, domain, people) {
  await tx.query("delete from users where split_part(email, '@', 2) = $1 and email <> all($2::text[])", [
    domain,
    people.map((person) => person.email),
  ]);
}

async function saveUsers(tx, people) {
  const column = (key) => people.map((person) => person[key]);
  await tx.query(
    `insert into users as u (email, name, persona_key, persona_title, persona_blurb, hosted_domain)
     select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
     on conflict (email) do update set
       name = excluded.name, persona_key = excluded.persona_key, persona_title = excluded.persona_title,
       persona_blurb = excluded.persona_blurb, hosted_domain = excluded.hosted_domain
     where (u.name, u.persona_key, u.persona_title, u.persona_blurb, u.hosted_domain)
       is distinct from (excluded.name, excluded.persona_key, excluded.persona_title, excluded.persona_blurb, excluded.hosted_domain)`,
    ["email", "name", "key", "title", "blurb", "hostedDomain"].map(column),
  );
}

async function saveMemberships(tx, sourceId, people) {
  const held = people.flatMap(({ email, memberships }) => memberships.map((principal) => ({ email, principal })));
  const params = [sourceId, held.map((m) => m.email), held.map((m) => m.principal)];
  await tx.query(
    `delete from principal_members m where source_id = $1 and not exists (
       select 1 from unnest($2::text[], $3::text[]) as h (email, principal)
       where h.email = m.member_email and h.principal = m.principal)`,
    params,
  );
  await tx.query(
    `insert into principal_members (source_id, member_email, principal)
     select $1::uuid, h.email, h.principal from unnest($2::text[], $3::text[]) as h (email, principal)
     on conflict do nothing`,
    params,
  );
}
