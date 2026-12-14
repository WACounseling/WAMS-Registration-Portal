# Connecting Veracross

Three connections, each with its own credentials from Veracross.

## 1. Single sign-on (OpenID Connect)

Families, students and staff are usually already signed in to Veracross when they follow the portal link, so they pass straight through. Anyone not signed in is sent to Veracross to sign in, then returned to the portal.

Ask Veracross to register an OAuth/OIDC application:

| Item | Value |
|---|---|
| Redirect URI | `{BASE_URL}/auth/callback` (for example `https://registration.woodward.edu/auth/callback`) |
| Grant | Authorization code, with PKCE (S256) |
| Scopes | `openid profile email` |
| Who may sign in | Middle school students, their parents/guardians, and staff |

Then set `VERACROSS_OIDC_ISSUER`, `VERACROSS_OIDC_CLIENT_ID`, `VERACROSS_OIDC_CLIENT_SECRET`.

**Confirm with Veracross:**
- Which claim carries the Veracross **person ID** (default `sub`; change `VERACROSS_PERSON_ID_CLAIM` if it is another claim). It must equal the `id` the Data API returns for students, parents and staff — that is how sign-ins are matched.
- That `email` is returned. It is only a fallback match, used when unique.
- The issuer URL for discovery (`/.well-known/openid-configuration`).
- A sign-out return URL, if you want people sent back to the Veracross portal (`VERACROSS_POST_LOGOUT_URL`).

Put the portal link in the Veracross parent, student and faculty portals. If the person is signed in to Veracross, it opens the landing page directly.

## 2. Data API (sync in)

Register an API client (client credentials) with **read** scopes for students, households/relationships, parents, staff/faculty, classes, enrollments; plus **write** on course requests if you will use API mode below. Set `VERACROSS_API_BASE`, `VERACROSS_API_TOKEN_URL`, `VERACROSS_API_CLIENT_ID`, `VERACROSS_API_CLIENT_SECRET`, `VERACROSS_API_SCOPES`.

`db/veracross-mapping.json` says which endpoint and field each piece of data comes from. **Every path and field name in it is a best guess to confirm against your Veracross API documentation** — change the file, not the code.

What the nightly sync does:
- **Staff**: matched to existing staff by email, then name. Veracross roles are rewritten through `role_map` (match your Veracross role names there). Department-head roles are managed in the portal, not overwritten.
- **Students** in the grades listed under `grades` in the mapping file (currently 7 and 8 — set this to the grades your Veracross records use for the registration cohort): added or updated; students no longer returned are deactivated, not deleted.
- **Parents/guardians**: linked to each of their students; a parent who is also staff shares one account.
- **Classes and enrollments**: kept in step. A class is only removed from a student's plan if no recommendation or decision has been made on it yet.
- Runs at `VERACROSS_SYNC_HOUR` nightly; IT, Principal and AP can run it now from the IT page; each run is recorded in `sync_runs` with counts and errors.

First-semester grades (`grades_s1`) are mapped but switched off; turn on when Veracross confirms the endpoint.

## 3. Sending final plans to scheduling

After final approval, plans are sent from the IT or admin page ("Send to Veracross"), one student or all.

- **File mode (default, `VERACROSS_EXPORT_MODE=file`)**: writes a Course Request import CSV to `VERACROSS_EXPORT_DIR` with the columns in `course_requests_out.file_columns` (one row per course; electives' backups as alternates with a rank). Import it with Veracross's Course Requests import. Cells are protected against spreadsheet formula injection.
- **API mode (`VERACROSS_EXPORT_MODE=api`)**: posts each request to `course_requests_out.api_path`. Use only after Veracross confirms the endpoint and payload.

The status (sent, needs resending after a later change, failed) shows on the IT and admin pages. A plan changed after it was sent is automatically marked "needs resending".

## Checklist of things to confirm with Veracross

- [ ] OIDC issuer, client ID/secret, redirect URI registered
- [ ] Person ID claim matches Data API `id`
- [ ] API client with the read scopes above
- [ ] Endpoint paths and field names in `db/veracross-mapping.json`
- [ ] Role names for `role_map`
- [ ] Course numbers in the catalog match Veracross course numbers
- [ ] Course Request import format (columns) or API endpoint
