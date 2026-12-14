# IT handoff checklist

What the portal needs from IT to go live, in order. Details are in [DEPLOY.md](DEPLOY.md) and [VERACROSS.md](VERACROSS.md).

## Owner to-do (registration lead)

- [ ] **Send IT the on-premise server credentials** (host, admin account, network/firewall contact).
- [ ] Confirm the public address (suggested `registration.woodward.edu`) and the help desk email/phone shown on the pages.
- [ ] Confirm this year's dates in Settings once live (recommendations, electives, parent sign-off, final approval).
- [ ] Have a Spanish speaker review the Spanish text on the family landing page and portal.

## IT

**Infrastructure**
- [ ] Cloud SQL for PostgreSQL instance and `wams` database in the school's Google Cloud project; backups on
- [ ] Run `db/setup-roles.sql` with new passwords; store them in the password manager
- [ ] Service account with Cloud SQL Client only; Auth Proxy service on the server
- [ ] Node.js 20/22, nginx, TLS certificate for the portal address, DNS record
- [ ] `/etc/wams-portal/portal.env` filled in (session secret generated, never committed)
- [ ] `npm run migrate`, start `wams-portal`, check `/health`

**Veracross**
- [ ] OIDC application registered with redirect `{BASE_URL}/auth/callback`
- [ ] Confirm the person ID claim matches the Data API `id`
- [ ] Data API client and scopes
- [ ] Confirm paths and fields in `db/veracross-mapping.json`, and `role_map` names
- [ ] First `npm run sync`; check student, family and class counts on the IT page
- [ ] Decide export mode (Course Request import file or API) and do one trial import with a few students
- [ ] Add the portal link to the Veracross parent, student and faculty portals

**Email**
- [ ] Google Workspace SMTP relay allows the server; set `EMAIL_ENABLED=true`; optionally limit recipient domains

**Before opening to families**
- [ ] `npm test` passes on the server copy
- [ ] Sign in as one real parent, student, teacher and department head (or use "view as") and confirm each sees only their own data
- [ ] Department-head and any other override roles set in Settings → Roles
- [ ] Course numbers in the catalog match Veracross
- [ ] Decide log and audit retention

## What is already done

- Live application with Veracross SSO, sessions, CSRF, CSP and rate limits
- Database schema with row-level security for every role, and a separate login role that cannot read data on its own
- Staff, departments, admin roles, sections and course catalog seeded; **no student or parent data** included
- Nightly Veracross sync, course request export, email queue, automatic reminders, new school year rollover
- Role-aware landing page (English and Spanish for families) with next steps, key dates and help
- Test environment and 19 security tests
- systemd and nginx configuration
