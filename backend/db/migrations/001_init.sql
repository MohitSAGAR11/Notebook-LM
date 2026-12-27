-- Company brain schema. Permissions and passages live in one database so a
-- single query filters and searches, and revoking access is one row delete.
create extension if not exists vector;

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique check (email = lower(email)),
  name          text,
  picture_url   text,
  google_sub    text unique,
  hosted_domain text,                 -- Google Workspace domain (the verified "hd" claim)
  persona_key   text unique,          -- set only for fictional demo personas
  persona_title text,
  persona_blurb text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz
);

create table sources (
  id                 uuid primary key default gen_random_uuid(),
  connector          text not null check (connector in ('demo', 'upload', 'drive', 'slack')),
  name               text not null,
  config             jsonb not null default '{}',
  credentials_sealed text,            -- AES-256-GCM, see src/lib/crypto.js
  sync_cursor        text,
  status             text not null default 'idle' check (status in ('idle', 'syncing', 'error')),
  last_error         text,
  last_synced_at     timestamptz,
  last_sync_stats    jsonb,
  created_by         uuid references users(id) on delete set null,
  created_at         timestamptz not null default now()
);

-- Group and channel membership, keyed by email so people who have not signed
-- in yet are still covered. user:, domain:, anyone and admin are derived in
-- src/auth/principals.js and must never be stored here.
create table principal_members (
  source_id    uuid not null references sources(id) on delete cascade,
  member_email text not null check (member_email = lower(member_email)),
  principal    text not null check (principal like 'group:%' or principal like 'slack-channel:%'),
  primary key (source_id, member_email, principal)
);
create index principal_members_email on principal_members (member_email);
create index principal_members_principal on principal_members (principal);

create table documents (
  id                uuid primary key default gen_random_uuid(),
  source_id         uuid not null references sources(id) on delete cascade,
  external_id       text not null,
  kind              text not null default 'file' check (kind in ('file', 'thread')),
  title             text not null,
  url               text,
  mime_type         text,
  owner_email       text,
  content_hash      text not null,
  chunk_count       integer not null default 0,
  acl_status        text not null default 'ok' check (acl_status in ('ok', 'unreadable')),
  acl_note          text,             -- plain-language reason when access is restricted to admins
  metadata          jsonb not null default '{}',
  source_updated_at timestamptz,
  acl_checked_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (source_id, external_id)
);

create table document_acl (
  document_id uuid not null references documents(id) on delete cascade,
  principal   text not null check (principal ~ '^(user:|group:|domain:|slack-channel:).+$' or principal in ('anyone', 'admin')),
  primary key (document_id, principal)
);
create index document_acl_principal on document_acl (principal, document_id);

create table chunks (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id) on delete cascade,
  chunk_index integer not null,
  heading     text,
  page        integer,
  text        text not null,
  chunk_hash  text not null,
  embedding   vector(384) not null,
  tsv         tsvector generated always as (to_tsvector('english', coalesce(heading, '') || ' ' || text)) stored,
  unique (document_id, chunk_index) deferrable initially deferred
);
create index chunks_tsv on chunks using gin (tsv);
-- Exact vector search on purpose: past ~50k chunks add HNSW with iterative
-- scan, because filtering after an approximate search can drop results.

create table conflicts (
  id          uuid primary key default gen_random_uuid(),
  chunk_a     uuid not null references chunks(id) on delete cascade,
  chunk_b     uuid not null references chunks(id) on delete cascade,
  document_a  uuid not null references documents(id) on delete cascade,
  document_b  uuid not null references documents(id) on delete cascade,
  topic       text,
  summary     text not null,
  claim_a     text,
  claim_b     text,
  confidence  real,
  stage       text not null check (stage in ('candidate', 'confirmed')), -- candidate: local model only
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  is_sample   boolean not null default false, -- seeded for the demo, shown to demo personas
  detected_at timestamptz not null default now(),
  decided_by  uuid references users(id) on delete set null,
  decided_at  timestamptz,
  check (document_a <> document_b),
  unique (chunk_a, chunk_b)
);

-- Remembers judged pairs by content, so the nightly scan never pays twice.
create table conflict_checks (
  pair_hash  text primary key,
  verdict    text not null check (verdict in ('conflict', 'refuted', 'unrelated')),
  detail     jsonb not null default '{}',
  checked_at timestamptz not null default now()
);

create table actions (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind in ('slack_reply')),
  status         text not null default 'proposed'
                 check (status in ('proposed', 'blocked', 'sending', 'sent', 'rejected', 'failed')),
  is_simulated   boolean not null default false,
  requested_by   uuid not null references users(id) on delete cascade,
  session_id     text, -- demo personas only: visitors share those accounts
  source_id      uuid not null references sources(id) on delete cascade,
  channel_id     text not null,
  channel_name   text,
  thread_ts      text not null,
  thread_excerpt text,
  question       text not null,
  draft          text not null,
  approved_text  text,
  used_document_ids uuid[] not null default '{}', -- every document the draft may reveal, cited or not
  citations      jsonb not null default '[]',
  audience_check jsonb,
  approved_by    uuid references users(id) on delete set null,
  approved_at    timestamptz,
  sent_at        timestamptz,
  external_ref   text,
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index actions_requested_by on actions (requested_by, created_at desc);

create table action_events (
  id        bigint generated always as identity primary key,
  action_id uuid not null references actions(id) on delete cascade,
  event     text not null,
  actor_id  uuid references users(id) on delete set null,
  detail    jsonb not null default '{}',
  at        timestamptz not null default now()
);

create table jobs (
  id          bigint generated always as identity primary key,
  kind        text not null,
  dedupe_key  text unique,
  payload     jsonb not null,
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts    integer not null default 0,
  last_error  text,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_queued on jobs (id) where status = 'queued';

create table eval_runs (
  id           uuid primary key default gen_random_uuid(),
  version      text not null,          -- 'v1' | 'v2'
  kind         text not null check (kind in ('retrieval', 'answers', 'leak', 'conflicts')),
  label        text not null,          -- what was really measured, shown as-is in the UI
  git_sha      text,
  metrics      jsonb not null,
  per_question jsonb,
  created_at   timestamptz not null default now()
);

create table query_log (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references users(id) on delete set null,
  is_demo            boolean not null default false,
  is_sample          boolean not null default false,
  question           text not null,
  rewritten          text,
  outcome            text not null check (outcome in ('answered', 'refused', 'passages', 'error')),
  top_score          real,
  llm_calls          integer not null default 0,
  timings            jsonb not null default '{}',
  cited_document_ids uuid[] not null default '{}',
  created_at         timestamptz not null default now()
);
create index query_log_created on query_log (created_at desc);

create table llm_usage (
  provider text not null,
  model    text not null,
  day      date not null,
  requests integer not null default 0,
  failures integer not null default 0,
  primary key (provider, model, day)
);

-- Answers to the suggested demo questions. The key covers the reader's exact
-- permissions and the state of the corpus, so a hit can never cross either.
create table prepared_answers (
  cache_key  text primary key,
  payload    jsonb not null,
  created_at timestamptz not null default now()
);
