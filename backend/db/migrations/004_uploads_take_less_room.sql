-- Searches don't use this index: they read every passage the person may see
-- anyway, for the vectors. It made random words take up to ten times the room of
-- their text, and kept that room after the file was deleted.
drop index chunks_tsv;

-- Nor do they ask where in a passage a word stands.
alter table chunks drop column tsv;
alter table chunks add column tsv tsvector
  generated always as (strip(to_tsvector('english', coalesce(heading, '') || ' ' || text))) stored;

-- What a document takes of the database, counted in ordinary passages (roomFor
-- in src/shared/passages.js). The limits for uploads are checked against it.
alter table documents add column room integer not null default 0;
update documents set room = chunk_count;
