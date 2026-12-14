# Deploying on the school server

Target: the school's on-premise Linux server, with the database in **Google Cloud SQL for PostgreSQL** in the school's Google Cloud project.

```
Browser ──https──> nginx (443, TLS) ──> Node app (127.0.0.1:3000) ──> Cloud SQL Auth Proxy (127.0.0.1:5432) ──> Cloud SQL
                                                    └──> Veracross (SSO + Data API), SMTP relay
```

## 1. Google Cloud SQL

1. In the Google Cloud project, create a **Cloud SQL for PostgreSQL 15 or 16** instance (smallest shared-core tier is plenty for one middle school; turn on automated backups and point-in-time recovery).
2. Create a database named `wams`.
3. Create a service account with only the **Cloud SQL Client** role. Download its key (or use workload identity) for the Auth Proxy.
4. Connect as the `postgres` user and run `db/setup-roles.sql`, replacing both `CHANGE-ME` passwords with strong ones kept in your password manager.

## 2. Server packages

```bash
# Node.js 20 or 22 LTS, nginx, and the Cloud SQL Auth Proxy
sudo useradd --system --home /opt/wams-portal --shell /usr/sbin/nologin wams
sudo mkdir -p /opt/wams-portal /etc/wams-portal /var/lib/wams-portal/exports
sudo chown -R wams:wams /var/lib/wams-portal
# copy this repository to /opt/wams-portal, then:
cd /opt/wams-portal && sudo -u wams npm ci --omit=optional
```

`--omit=optional` skips the embedded test database, which the live server does not need.

## 3. Cloud SQL Auth Proxy

1. Install the proxy binary to `/usr/local/bin/cloud-sql-proxy`.
2. Put the service account key at `/etc/wams-portal/cloudsql-sa.json` (owner `wams`, mode 600).
3. Copy `deploy/cloud-sql-proxy.service` to `/etc/systemd/system/`, replace `PROJECT_ID:REGION:INSTANCE_NAME` with the instance connection name, then `sudo systemctl enable --now cloud-sql-proxy`.

## 4. Settings

Copy `.env.example` to `/etc/wams-portal/portal.env` (owner root, group wams, mode 640) and fill it in:

- `BASE_URL` — the public https address, for example `https://registration.woodward.edu`.
- `SESSION_SECRET` — 48 random bytes: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.
- `DATABASE_URL` — `wams_server` through the proxy (`127.0.0.1:5432`, `DATABASE_SSL=off`).
- `DATABASE_OWNER_URL` — `wams_owner`, used only for migrations. You can leave it out of the file and pass it only when migrating.
- `VERACROSS_*` — see [VERACROSS.md](VERACROSS.md).
- Email — Google Workspace SMTP relay recommended; set `EMAIL_ENABLED=true` when ready.

The server refuses to start in production if `BASE_URL` is not https, the session secret is short, or the SSO settings are missing.

## 5. Create the tables and load staff

```bash
cd /opt/wams-portal
sudo -u wams env $(grep -v '^#' /etc/wams-portal/portal.env | xargs) npm run migrate
```

This creates the schema, helper functions and row-level security policies, and loads staff, departments, admin roles, sections and the course catalog from `db/seed/`. It is safe to run again after an update.

## 6. App service and nginx

```bash
sudo cp deploy/wams-portal.service /etc/systemd/system/
sudo systemctl enable --now wams-portal
sudo cp deploy/nginx.conf /etc/nginx/sites-available/wams-portal   # set server_name and certificate paths
sudo ln -s /etc/nginx/sites-available/wams-portal /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
curl -s https://registration.woodward.edu/health    # {"ok":true,"mode":"production"}
```

Keep `TRUST_PROXY=1` (one nginx in front). Only port 443 (and 80 for the redirect) should be open to the network.

## 7. First Veracross sync

```bash
sudo -u wams env $(grep -v '^#' /etc/wams-portal/portal.env | xargs) npm run sync
```

After that it runs nightly at `VERACROSS_SYNC_HOUR`. Admins and IT can also run it from the IT page.

## Updating

```bash
cd /opt/wams-portal && git pull && sudo -u wams npm ci --omit=optional
sudo -u wams env $(grep -v '^#' /etc/wams-portal/portal.env | xargs) npm run migrate
sudo systemctl restart wams-portal
```

## Logs

`journalctl -u wams-portal -f`. Sign-ins, saves and Veracross activity are also in the `audit_log` and `sync_runs` tables.
