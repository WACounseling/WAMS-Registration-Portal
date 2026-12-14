# WAMS Course Registration Portal (live version)

The Woodward Academy Middle School course registration portal: teachers recommend next year's courses, students choose electives (with 1–3 backup choices), parents review, ask questions, request waivers and sign, and the Principal or Assistant Principal gives final approval before the plan goes to Veracross scheduling.

This is the **live** build of the clickable demo. It holds **no student or parent data**. Staff names, departments, admin roles and the course catalog are kept as seed data; students, families, classes and enrollments arrive from Veracross.

| | |
|---|---|
| Sign-in | Veracross single sign-on (OpenID Connect, authorization code + PKCE). People arriving already signed in to Veracross go straight through; anyone else is sent to Veracross. |
| Data | Google Cloud SQL for PostgreSQL (the school's Google Cloud project), with row-level security. |
| Hosting | The school's on-premise server: Node.js 20+ behind nginx, with the Cloud SQL Auth Proxy. |
| Veracross data | Nightly sync in (students, families, staff roles, classes, enrollments). Final plans go out as Course Request import files, or by API once confirmed. |
| Security | Every request runs as the signed-in person. Parents and students see only their own family; teachers only their classes; department heads only their department; admins everything. Enforced in the application **and** in the database. See [docs/SECURITY.md](docs/SECURITY.md). |

## Start here

| If you are… | Read |
|---|---|
| IT, setting up the server | [docs/HANDOFF.md](docs/HANDOFF.md) (checklist), then [docs/DEPLOY.md](docs/DEPLOY.md) |
| Connecting Veracross | [docs/VERACROSS.md](docs/VERACROSS.md) |
| Reviewing security | [docs/SECURITY.md](docs/SECURITY.md) |
| Trying it or running the tests | [docs/TESTING.md](docs/TESTING.md) |

## Quick try (no database, no Veracross)

```bash
npm install
npm run test-env        # http://localhost:3000 — pick any sample person to sign in as
npm test                # 19 security tests, one per role and rule
```

Test mode uses an embedded database and made-up sample families. It refuses to start when `NODE_ENV=production` or when `DATABASE_URL` is set, so it can never run against live data.

## Layout

```
server/            Express app
  index.js         routes, headers, rate limits
  auth.js          Veracross SSO, sessions, CSRF, sign-in guard
  landing.js       role-aware landing page, no-access and signed-out pages
  identity.js      who is this person and which roles do they hold
  boot.js          builds each person's scoped data (with field redaction)
  policy.js        what each role may change
  save.js          writes changes as the user, then follow-on rules
  veracross/       Data API client, nightly sync, course request export
  jobs.js          email queue, nightly sync, automatic reminders
  testmode/        sample data and person picker (test mode only)
public/app.html    the portal interface
db/schema.sql      tables, helper functions, row-level security policies
db/setup-roles.sql one-time Cloud SQL role setup
db/seed/           staff, departments, sections, course catalog
db/veracross-mapping.json  Veracross field mapping (confirm with Veracross)
deploy/            systemd units and nginx config
scripts/           migrate, manual sync
test/              security test suite
```
