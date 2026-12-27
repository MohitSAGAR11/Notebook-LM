-- Someone trying the site without an account. Their user row, files and
-- everything made from them are deleted after this moment (src/auth/guests.js).
alter table users add column guest_expires_at timestamptz;
create index users_guest_expiry on users (guest_expires_at) where guest_expires_at is not null;
