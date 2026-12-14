# Testing

## Test environment

```bash
npm install          # includes the embedded test database
npm run test-env     # http://localhost:3000
```

Test mode:
- uses an embedded PostgreSQL (PGlite) in memory, with the same schema and row-level security as production;
- loads real staff and admin names and roles, plus **made-up** sample students and families (`server/testmode/sample-data.json`, test only, never loaded in production);
- replaces Veracross sign-in with a person picker so you can sign in as any student, parent, teacher, department head or admin and check what they can see;
- refuses to start with `NODE_ENV=production` or a `DATABASE_URL`.

Use it to train staff, try changes, or check a reported problem without touching live data.

## Automated tests

```bash
npm test
```

19 tests, each starting a fresh test-mode server:

- pages redirect to sign-in; the API returns 401 when signed out
- a parent sees only their own children, a student only themself, a teacher only their classes, a department head only their department, admins everyone
- private fields (teacher notes, co-parent email, other classes) are not sent
- CSRF token and origin are required
- forbidden writes are refused (a parent approving a plan, a teacher editing another class, a student changing a signed-off plan)
- parents sign only for their own children; messages reach only the right people
- a teacher's change after a parent signed reopens the plan and alerts the family
- final approval only by the Principal or AP; Veracross actions only by them or IT
- "view as" is read-only and logged
- row-level security checked directly in the database
- security headers present

Run them after every change, and before each deployment.
