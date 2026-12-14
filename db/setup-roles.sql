-- One-time database setup (run as the Cloud SQL "postgres" user, in the wams database).
-- 1. The owner role runs migrations (npm run migrate) and owns the tables.
-- 2. The server role is what the web server logs in as. It has no table privileges of its
--    own (NOINHERIT); every request switches to wams_app (row-level security applies) and
--    background jobs switch to wams_sync.
-- Replace the passwords, and store them in your secret manager, not in this file.

CREATE ROLE wams_owner LOGIN PASSWORD 'CHANGE-ME-owner';
CREATE ROLE wams_app  NOLOGIN;
CREATE ROLE wams_sync NOLOGIN;
CREATE ROLE wams_server LOGIN NOINHERIT PASSWORD 'CHANGE-ME-server';
GRANT wams_app, wams_sync TO wams_server;
GRANT wams_app, wams_sync TO wams_owner;
GRANT CREATE, CONNECT ON DATABASE wams TO wams_owner;
GRANT CONNECT ON DATABASE wams TO wams_server;
-- After this, run:  DATABASE_OWNER_URL=postgres://wams_owner:...@127.0.0.1:5432/wams npm run migrate
