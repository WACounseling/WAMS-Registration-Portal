# Security model

The rule the school set: **"The interface must be locked down to the signed-in user with role and row based security."** Parents and students only ever see their own data or their student's data. Teachers only see their classes. Department heads only see their department. Admins see everything.

This is enforced in **two independent layers**, so a bug in one does not expose data:

1. **Application layer** (Node): decides what each person's screen is built from, removes private fields, and checks every change against a written policy.
2. **Database layer** (PostgreSQL row-level security): every query runs as the signed-in person, and the database itself refuses rows and writes they are not entitled to, even if the application asked for them.

## 1. Who someone is

- **Sign-in** is Veracross single sign-on only (OpenID Connect, authorization code flow with PKCE, `state` and `nonce`). There are no portal passwords.
- A Veracross account is matched to a portal person by **Veracross person ID** (`sub` claim by default), then by a **unique** email if `VERACROSS_MATCH_BY_EMAIL=true`. An account that matches nobody, or matches more than one person, lands on a "no access" page. Nothing is created automatically.
- **Roles** come from Veracross (synced nightly through `role_map` in `db/veracross-mapping.json`), plus **portal overrides** that the Principal, AP or IT can add or switch off in Settings → Roles (for example a department head role, which Veracross does not carry). Effective roles = Veracross roles − overrides switched off + override roles. Nobody can remove their own admin role.
- Someone with several roles (a teacher who is also a parent) gets a role switch in the header. Each role is a separate "persona"; the server checks on every request that the persona sent belongs to the signed-in person.

| Role | Sees | Can change |
|---|---|---|
| Student | Own plan only | Own electives and backups, until final approval |
| Parent / guardian | Each of their own students (toggle between children) | Sign; questions; waiver requests; undo own signature before final approval |
| Teacher | Students in classes they teach; electives in their own area | Recommendations for their own class rows only, with valid courses |
| Department head | Their department's rows, courses and demand | Department decisions within scope: teacher-recommended level changes, and student requests that do not match the teacher (approve, deny, or send to the Principal and AP; once sent, only the Principal or AP can decide). Can message the families of students in their department. Their comments are removed before data reaches a family. |
| Counselor | All students (admin) | Admin tasks; not final approval |
| Principal, Assistant Principal | Everything | Everything, including final approval, settings, roles, new school year |
| IT | Everything, read-only for plans | Veracross sync/send, roles, "view as" |

## 2. Sessions and requests

- Session cookie `wams.sid`: `HttpOnly`, `Secure` (production), `SameSite=Lax`, signed with `SESSION_SECRET`. Sessions are stored in the database, regenerated at sign-in, expire after `SESSION_IDLE_MINUTES` idle and `SESSION_MAX_HOURS` total.
- **CSRF**: every change carries an `X-WAMS-CSRF` token (timing-safe comparison) and the request `Origin` must match `BASE_URL`.
- **Headers**: Content Security Policy with a per-request nonce (no inline script runs without it, no third-party scripts), `frame-ancestors 'none'`, HSTS, `no-store` caching on pages and API, `nosniff`, same-origin referrer policy.
- **Rate limits**: sign-in 100 per 15 minutes per address; API 300 per minute.
- Signing out of the portal ends the portal session only; it does not sign the person out of Veracross.

## 3. Database (row-level security)

Roles (see `db/setup-roles.sql`):

| Database role | Used for | Notes |
|---|---|---|
| `wams_owner` | Migrations only (`npm run migrate`) | Owns the schema |
| `wams_server` | The login the app connects with | `NOINHERIT`: on its own it can't even read the schema |
| `wams_app` | Every web request | Row-level security applies |
| `wams_sync` | Nightly sync, email, follow-on rules | Not reachable from a web request's own queries |

Each web request runs in a transaction that does `SET LOCAL ROLE wams_app` and sets `wams.pid` (the person) and `wams.readonly`. The policies then call `SECURITY DEFINER` helper functions — `can_see_student`, `teaches`, `my_depts`, `is_guardian_of`, `is_admin`, `is_decider`, `record_visible`, `writable` — so a teacher's `SELECT * FROM records` simply returns their own classes' rows.

Additional rules in the database:
- A **restrictive** policy means final approval, settings and archives can only be written by the Principal/AP, and Veracross status only by them or IT, whatever other policy allows.
- **Events** (activity history, messages) are append-only: no update or delete grants.
- Teacher-only notes and private dismissals are visible only to their owner.

## 4. What is hidden from whom (field redaction)

- Teacher internal notes: never sent to families or students.
- Decision comments, signatures' method and admin notes: admins only.
- Other teachers' classes: shown to a teacher only as a placeholder ("another class"), with no detail.
- Parent names and emails: hidden from teachers; a co-parent's email is hidden from the other parent; emails are visible only to admins and the person themselves.
- Staff see only electives in their own area or department.

## 5. "View as" (support)

IT and admins can view the portal as another person to help them. It is **read-only** (the database `writable()` check refuses every write), requires a typed **reason**, cannot target another admin, shows a banner, and every start and end is logged.

## 6. Audit

`audit_log` records sign-ins, sign-in failures, sign-outs, views, every save (who, persona, what), view-as sessions, role changes, Veracross sends and syncs. Each student's plan also carries its own change history. Admins can read the audit log; nobody can edit it through the app.

## 7. Test mode cannot reach live data

`WAMS_MODE=test` uses an embedded database and made-up people. The server refuses to start in test mode when `NODE_ENV=production` or when `DATABASE_URL` is set, and the test sign-in picker exists only in test mode.

## 8. Checks run

- `npm test` — 19 tests covering every role's visibility and write rules, CSRF, forbidden writes, view-as, direct database row-level security and headers.
- Production path against real PostgreSQL 16 with the Cloud SQL role layout: a parent's queries return only their child; a teacher sees no other class's data; a parent inserting a final approval is refused by the database; `wams_server` without `SET ROLE` gets "permission denied".
- Full sign-in round trip against a mock OpenID provider: secure cookie, landing, sign-out, unknown account → no access, audit rows written.
- `npm audit`: 0 vulnerabilities.

## Things IT should review

- Session and rate-limit values for your environment.
- Whether to restrict outgoing email to school domains (`MAIL_ALLOWED_RECIPIENT_DOMAINS`).
- Backups and retention for Cloud SQL, and who holds `wams_owner`.
- Firewall: only nginx (443) should be reachable; Node listens on localhost.
