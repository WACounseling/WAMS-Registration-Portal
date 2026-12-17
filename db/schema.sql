-- WAMS Course Registration Portal: database schema
-- PostgreSQL 14+ (Google Cloud SQL for PostgreSQL in production).
--
-- Security model
--   * Tables are owned by the migration role (the role that runs this file).
--   * The web server connects as a login role that is a member of wams_app and
--     wams_sync. Every request runs in a transaction that does
--       SET LOCAL ROLE wams_app;  SELECT set_config('wams.pid', <person id>, true);
--     so row-level security (RLS) below decides which rows the signed-in person
--     can read or change. The server never uses the owner role at request time.
--   * Veracross sync and scheduled jobs use SET LOCAL ROLE wams_sync, which has
--     its own policies (full access) and is never used for a web request.
--   * The application also checks every write (server/policy.js). RLS is the
--     second, independent layer: a bug in a query cannot leak another family's rows.

-- ---------------------------------------------------------------- roles
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wams_app')  THEN CREATE ROLE wams_app  NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wams_sync') THEN CREATE ROLE wams_sync NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS wams;
GRANT USAGE ON SCHEMA wams TO wams_app, wams_sync;
SET search_path = wams, public;

-- ---------------------------------------------------------------- people and roles
CREATE TABLE IF NOT EXISTS people (
  pid           text PRIMARY KEY,                 -- 'vc:<veracross person id>' or 'staff:<key>' before first sync
  kind          text NOT NULL CHECK (kind IN ('staff','student','parent')),
  first_name    text NOT NULL DEFAULT '',
  last_name     text NOT NULL DEFAULT '',
  email         text,
  veracross_id  text UNIQUE,
  active        boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS people_email ON people (lower(email));

-- Teachers and staff who appear in the portal (the key is used throughout the app).
CREATE TABLE IF NOT EXISTS staff (
  staff_key     text PRIMARY KEY,                 -- e.g. 'bevington'
  pid           text REFERENCES people(pid) ON UPDATE CASCADE,
  display_name  text NOT NULL,
  department    text NOT NULL DEFAULT '',
  room          text NOT NULL DEFAULT '',
  map_measures  jsonb NOT NULL DEFAULT '[]'      -- MAP measures shown on this teacher's rosters
);

-- Departments and how a class is assigned to one.
CREATE TABLE IF NOT EXISTS departments (
  dept_key      text PRIMARY KEY,                 -- 'eng','math','sci','ss','lit','wl','pe','art','pa'
  name          text NOT NULL,
  subjects      text[] NOT NULL,                  -- subject names that belong to the department
  name_include  text,                             -- optional regex a course name must match
  name_exclude  text,                             -- optional regex a course name must not match
  elective_area boolean NOT NULL DEFAULT false
);

-- Roles. source='veracross' rows are rewritten by every sync.
-- source='override' rows are managed in the portal (Settings > Roles) and win:
--   active=true adds a role, active=false removes a Veracross role.
CREATE TABLE IF NOT EXISTS staff_roles (
  pid     text NOT NULL REFERENCES people(pid) ON UPDATE CASCADE ON DELETE CASCADE,
  role    text NOT NULL CHECK (role IN ('teacher','dept_head','counselor','principal','assistant_principal','it')),
  scope   text NOT NULL DEFAULT '',              -- dept_key for dept_head, grade ('7'/'8') for counselor
  source  text NOT NULL CHECK (source IN ('veracross','override')),
  active  boolean NOT NULL DEFAULT true,
  note    text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pid, role, scope, source)
);

-- Elective areas whose teacher approves elective requests (Orchestra -> Gina Calloway, ...).
CREATE TABLE IF NOT EXISTS elective_areas (
  subject    text PRIMARY KEY,
  staff_key  text NOT NULL REFERENCES staff(staff_key) ON UPDATE CASCADE
);

-- ---------------------------------------------------------------- students and families
CREATE TABLE IF NOT EXISTS students (
  sid            text PRIMARY KEY,                -- 'S<veracross id>' (test data uses its own ids)
  pid            text NOT NULL REFERENCES people(pid) ON UPDATE CASCADE,
  student_number text NOT NULL DEFAULT '',
  grade          int  NOT NULL CHECK (grade IN (7,8)),
  homeroom       text NOT NULL DEFAULT '',
  counselor_key  text NOT NULL DEFAULT '',        -- admin key: 'williams' or 'draper'
  map_scores     jsonb NOT NULL DEFAULT '{}',
  flags          jsonb NOT NULL DEFAULT '{}',
  active         boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS guardians (
  sid         text NOT NULL REFERENCES students(sid) ON DELETE CASCADE,
  parent_pid  text NOT NULL REFERENCES people(pid) ON UPDATE CASCADE ON DELETE CASCADE,
  relationship text NOT NULL DEFAULT 'Parent',
  can_view    boolean NOT NULL DEFAULT true,
  can_sign    boolean NOT NULL DEFAULT true,
  sort        int NOT NULL DEFAULT 0,
  PRIMARY KEY (sid, parent_pid)
);

-- ---------------------------------------------------------------- classes
CREATE TABLE IF NOT EXISTS sections (
  section_id   text PRIMARY KEY,                  -- veracross class id, or '<staff>|<block>|<grade>'
  staff_key    text REFERENCES staff(staff_key) ON UPDATE CASCADE,
  block        text NOT NULL DEFAULT '',
  grades       int[] NOT NULL DEFAULT '{}',
  course_name  text NOT NULL,
  level        text NOT NULL DEFAULT '',
  cap          int  NOT NULL DEFAULT 18,
  subject      text NOT NULL DEFAULT '',
  dept_key     text
);

-- A student's current classes, in a stable order (idx is used in record keys).
CREATE TABLE IF NOT EXISTS enrollments (
  sid          text NOT NULL REFERENCES students(sid) ON DELETE CASCADE,
  idx          int  NOT NULL,
  subject      text NOT NULL,
  course_name  text NOT NULL,
  level        text NOT NULL DEFAULT '',
  next_course  text,                              -- catalog id of the default course next year
  staff_key    text,
  block        text NOT NULL DEFAULT '',
  section_id   text,
  dept_key     text,
  grade_s1     text NOT NULL DEFAULT '',
  grade_s2     text NOT NULL DEFAULT '',
  PRIMARY KEY (sid, idx)
);
CREATE INDEX IF NOT EXISTS enrollments_staff ON enrollments (staff_key);
CREATE INDEX IF NOT EXISTS enrollments_dept  ON enrollments (dept_key);

-- Current course -> next year's default course (editable in Settings).
CREATE TABLE IF NOT EXISTS course_progression (
  subject      text NOT NULL,
  course_name  text NOT NULL,
  next_course  text NOT NULL,
  PRIMARY KEY (subject, course_name)
);

-- ---------------------------------------------------------------- who can see which student
-- Rebuilt by wams.refresh_access(); read by the RLS policies below.
CREATE TABLE IF NOT EXISTS student_access (
  sid     text NOT NULL REFERENCES students(sid) ON DELETE CASCADE,
  pid     text NOT NULL REFERENCES people(pid) ON UPDATE CASCADE ON DELETE CASCADE,
  reason  text NOT NULL CHECK (reason IN ('self','guardian','teacher','dept_head','elective_area','request')),
  PRIMARY KEY (sid, pid, reason)
);
CREATE INDEX IF NOT EXISTS student_access_pid ON student_access (pid);

-- ---------------------------------------------------------------- workflow records
-- One row per record: a recommendation (kind 'recs', rkey 'sid|idx'), a student's
-- elective plan (kind 'el', rkey sid), a parent signature ('ap'), a waiver ('wv'), ...
-- staff_key / dept_key say which teacher and department a row belongs to.
CREATE TABLE IF NOT EXISTS records (
  kind        text NOT NULL,
  rkey        text NOT NULL,
  sid         text REFERENCES students(sid) ON DELETE CASCADE,
  staff_key   text,
  dept_key    text,
  owner_pid   text,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  PRIMARY KEY (kind, rkey)
);
CREATE INDEX IF NOT EXISTS records_sid ON records (sid);

-- Append-only streams: history log, notifications, messages, waiver history.
-- Rows are inserted, never updated; only the new-school-year step clears them.
CREATE TABLE IF NOT EXISTS events (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL,                      -- 'log','al','tal','aal','msg','wvx','vxl'
  sid         text REFERENCES students(sid) ON DELETE CASCADE,
  staff_key   text,                               -- for 'tal' (teacher notifications)
  data        jsonb NOT NULL,
  actor_pid   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_kind_sid ON events (kind, sid);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  data  jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

-- ---------------------------------------------------------------- audit, email, sync
CREATE TABLE IF NOT EXISTS audit_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  actor_pid  text,
  actor_name text,
  as_pid     text,                                -- set while IT is using View as
  action     text NOT NULL,
  sid        text,
  detail     jsonb NOT NULL DEFAULT '{}',
  ip         text
);
CREATE INDEX IF NOT EXISTS audit_sid ON audit_log (sid);
CREATE INDEX IF NOT EXISTS audit_at  ON audit_log (at);

CREATE TABLE IF NOT EXISTS outbox (
  id          bigserial PRIMARY KEY,
  to_email    text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  error       text,
  tries       int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id          bigserial PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  direction   text NOT NULL CHECK (direction IN ('in','out')),
  ok          boolean,
  summary     jsonb NOT NULL DEFAULT '{}',
  error       text
);

-- express-session store (connect-pg-simple)
CREATE TABLE IF NOT EXISTS sessions (
  sid    varchar NOT NULL PRIMARY KEY,
  sess   json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expire ON sessions (expire);

-- ---------------------------------------------------------------- context helpers
-- The server sets wams.pid (who is signed in) and wams.readonly ('1' while IT uses View as).
CREATE OR REPLACE FUNCTION wams.pid() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('wams.pid', true), '') $$;

CREATE OR REPLACE FUNCTION wams.writable() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('wams.readonly', true), '') <> '1' AND wams.pid() IS NOT NULL $$;

-- Effective roles: Veracross roles, minus overrides that switch them off, plus override roles.
CREATE OR REPLACE VIEW wams.effective_roles AS
  SELECT r.pid, r.role, r.scope FROM wams.staff_roles r
   WHERE r.source = 'veracross' AND r.active
     AND NOT EXISTS (SELECT 1 FROM wams.staff_roles o WHERE o.source='override' AND NOT o.active
                      AND o.pid=r.pid AND o.role=r.role AND o.scope=r.scope)
  UNION
  SELECT pid, role, scope FROM wams.staff_roles WHERE source='override' AND active;

-- SECURITY DEFINER: these read the role tables regardless of the caller's RLS.
CREATE OR REPLACE FUNCTION wams.has_role(r text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.effective_roles WHERE pid = wams.pid() AND role = r) $$;

CREATE OR REPLACE FUNCTION wams.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.effective_roles WHERE pid = wams.pid()
                  AND role IN ('principal','assistant_principal','counselor','it')) $$;

-- Principal / AP decide (final approval, waivers, settings).
CREATE OR REPLACE FUNCTION wams.is_decider() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.effective_roles WHERE pid = wams.pid()
                  AND role IN ('principal','assistant_principal')) $$;

CREATE OR REPLACE FUNCTION wams.my_staff_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT staff_key FROM wams.staff WHERE pid = wams.pid() LIMIT 1 $$;

CREATE OR REPLACE FUNCTION wams.my_depts() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT coalesce(array_agg(scope), '{}') FROM wams.effective_roles WHERE pid = wams.pid() AND role = 'dept_head' $$;

CREATE OR REPLACE FUNCTION wams.can_see_student(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT wams.is_admin() OR EXISTS (SELECT 1 FROM wams.student_access WHERE sid = s AND pid = wams.pid()) $$;

-- Family: the student themself or a guardian who can view.
CREATE OR REPLACE FUNCTION wams.is_family_of(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.student_access WHERE sid = s AND pid = wams.pid() AND reason IN ('self','guardian')) $$;

CREATE OR REPLACE FUNCTION wams.is_guardian_of(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.guardians WHERE sid = s AND parent_pid = wams.pid() AND can_view) $$;

CREATE OR REPLACE FUNCTION wams.teaches(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.student_access WHERE sid = s AND pid = wams.pid() AND reason = 'teacher') $$;

-- Department head of one of the student's classes (they can message the family about a decision).
CREATE OR REPLACE FUNCTION wams.heads_for(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.student_access WHERE sid = s AND pid = wams.pid() AND reason = 'dept_head') $$;

CREATE OR REPLACE FUNCTION wams.is_staff_of(s text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT EXISTS (SELECT 1 FROM wams.student_access WHERE sid = s AND pid = wams.pid()
                  AND reason IN ('teacher','dept_head','elective_area','request')) $$;

-- A row tied to one class (recommendation, department decision, elective request):
-- visible to the class's teacher and to the head of the class's department.
CREATE OR REPLACE FUNCTION wams.owns_class_row(sk text, dk text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS
$$ SELECT (sk IS NOT NULL AND sk = wams.my_staff_key()) OR (dk IS NOT NULL AND dk = ANY (wams.my_depts())) $$;

-- Rebuild student_access from guardians, enrollments, departments and requests.
CREATE OR REPLACE FUNCTION wams.refresh_access() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = wams, public AS $$
BEGIN
  DELETE FROM wams.student_access;
  INSERT INTO wams.student_access (sid, pid, reason)
    SELECT sid, pid, 'self' FROM wams.students WHERE active
  UNION
    SELECT g.sid, g.parent_pid, 'guardian' FROM wams.guardians g JOIN wams.students s USING (sid) WHERE s.active AND g.can_view
  UNION
    SELECT e.sid, st.pid, 'teacher' FROM wams.enrollments e JOIN wams.staff st ON st.staff_key = e.staff_key WHERE st.pid IS NOT NULL
  UNION
    SELECT e.sid, r.pid, 'dept_head' FROM wams.enrollments e JOIN wams.effective_roles r ON r.role = 'dept_head' AND r.scope = e.dept_key
  UNION
    SELECT r.sid, st.pid, 'elective_area' FROM wams.records r JOIN wams.staff st ON st.staff_key = r.staff_key
     WHERE r.kind = 'er' AND r.sid IS NOT NULL AND st.pid IS NOT NULL
  UNION
    SELECT r.sid, h.pid, 'dept_head' FROM wams.records r JOIN wams.effective_roles h ON h.role = 'dept_head' AND h.scope = r.dept_key
     WHERE r.kind IN ('er','elpick') AND r.sid IS NOT NULL
  UNION
    SELECT r.sid, st.pid, 'request' FROM wams.records r JOIN wams.staff st ON st.staff_key = r.staff_key
     WHERE r.kind = 'rq' AND r.sid IS NOT NULL AND st.pid IS NOT NULL;
END $$;

-- ---------------------------------------------------------------- privileges
GRANT SELECT ON people, staff, departments, staff_roles, elective_areas, students, guardians,
                sections, enrollments, course_progression, student_access, records, events,
                settings, effective_roles TO wams_app;
GRANT INSERT, UPDATE, DELETE ON records, settings, staff_roles TO wams_app;
GRANT INSERT ON events, audit_log, outbox TO wams_app;
GRANT SELECT ON audit_log, sync_runs, outbox TO wams_app;
GRANT UPDATE (map_scores) ON students TO wams_app;
GRANT UPDATE (grade_s1, grade_s2, next_course) ON enrollments TO wams_app;
GRANT INSERT, UPDATE, DELETE ON course_progression TO wams_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO wams_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA wams TO wams_app, wams_sync;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA wams TO wams_sync;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA wams TO wams_app, wams_sync;

-- ---------------------------------------------------------------- row-level security
ALTER TABLE people         ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_roles    ENABLE ROW LEVEL SECURITY;
ALTER TABLE students       ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardians      ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollments    ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE records        ENABLE ROW LEVEL SECURITY;
ALTER TABLE events         ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox         ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_runs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_progression ENABLE ROW LEVEL SECURITY;

-- The sync role may do anything (it is never used for web requests).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['people','staff_roles','students','guardians','enrollments','student_access',
                           'records','events','settings','audit_log','outbox','sync_runs','course_progression'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS sync_all ON wams.%I', t);
    EXECUTE format('CREATE POLICY sync_all ON wams.%I TO wams_sync USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

-- people: staff names are visible to everyone signed in; students and parents only when related.
DROP POLICY IF EXISTS app_read ON people;
CREATE POLICY app_read ON people FOR SELECT TO wams_app USING (
  wams.pid() IS NOT NULL AND (
    kind = 'staff' OR pid = wams.pid() OR wams.is_admin()
    OR (kind = 'student' AND EXISTS (SELECT 1 FROM wams.students s WHERE s.pid = people.pid AND wams.can_see_student(s.sid)))
    OR (kind = 'parent'  AND EXISTS (SELECT 1 FROM wams.guardians g WHERE g.parent_pid = people.pid AND wams.can_see_student(g.sid)))));

DROP POLICY IF EXISTS app_read ON staff_roles;
CREATE POLICY app_read ON staff_roles FOR SELECT TO wams_app USING (wams.pid() IS NOT NULL);
DROP POLICY IF EXISTS app_write ON staff_roles;
CREATE POLICY app_write ON staff_roles FOR ALL TO wams_app
  USING (source = 'override' AND wams.writable() AND (wams.is_decider() OR wams.has_role('it')))
  WITH CHECK (source = 'override' AND wams.writable() AND (wams.is_decider() OR wams.has_role('it')));

DROP POLICY IF EXISTS app_read ON students;
CREATE POLICY app_read ON students FOR SELECT TO wams_app USING (wams.can_see_student(sid));
DROP POLICY IF EXISTS app_map ON students;
CREATE POLICY app_map ON students FOR UPDATE TO wams_app USING (wams.is_decider() AND wams.writable()) WITH CHECK (wams.is_decider());

DROP POLICY IF EXISTS app_read ON guardians;
CREATE POLICY app_read ON guardians FOR SELECT TO wams_app USING (wams.is_admin() OR wams.is_family_of(sid));

DROP POLICY IF EXISTS app_read ON enrollments;
CREATE POLICY app_read ON enrollments FOR SELECT TO wams_app USING (
  wams.is_admin() OR wams.is_family_of(sid) OR wams.owns_class_row(staff_key, dept_key));
DROP POLICY IF EXISTS app_grades ON enrollments;
CREATE POLICY app_grades ON enrollments FOR UPDATE TO wams_app USING (wams.is_decider() AND wams.writable()) WITH CHECK (wams.is_decider());

DROP POLICY IF EXISTS app_read ON student_access;
CREATE POLICY app_read ON student_access FOR SELECT TO wams_app USING (wams.is_admin() OR pid = wams.pid());

DROP POLICY IF EXISTS app_read ON course_progression;
CREATE POLICY app_read ON course_progression FOR SELECT TO wams_app USING (wams.pid() IS NOT NULL);
DROP POLICY IF EXISTS app_write ON course_progression;
CREATE POLICY app_write ON course_progression FOR ALL TO wams_app USING (wams.is_decider() AND wams.writable()) WITH CHECK (wams.is_decider());

-- records: what each relationship may read.
--   family (student or guardian): their own plan, signatures, waivers, requests, messages
--   class teacher / department head: rows for their own classes or department
--   any staff related to the student: messages and the (redacted) elective plan
--   admins: everything
--   staff-only kinds (Veracross status, reminders) are never visible to families.
CREATE OR REPLACE FUNCTION wams.record_visible(k text, s text, sk text, dk text, o text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = wams, public AS $$
  SELECT CASE
    WHEN wams.pid() IS NULL THEN false
    WHEN wams.is_admin() THEN true
    WHEN k IN ('cfg','sub') THEN true
    WHEN k IN ('urd','dis') THEN o = wams.pid()
    WHEN k IN ('vx','vxs','rml','arch','fb','seen') THEN false
    WHEN s IS NULL THEN false
    WHEN k IN ('el','ap','wv','fin','un','pfc') AND wams.is_family_of(s) THEN true
    WHEN k IN ('recs','dc','er','rq','sr') AND wams.is_family_of(s) THEN true
    WHEN k IN ('recs','dc','er','rq','sr') AND wams.owns_class_row(sk, dk) THEN true
    WHEN k = 'el' AND wams.is_staff_of(s) THEN true
    ELSE false END $$;

DROP POLICY IF EXISTS app_read ON records;
CREATE POLICY app_read ON records FOR SELECT TO wams_app USING (wams.record_visible(kind, sid, staff_key, dept_key, owner_pid));
DROP POLICY IF EXISTS app_ins ON records;
CREATE POLICY app_ins ON records FOR INSERT TO wams_app WITH CHECK (wams.writable() AND (
  wams.is_admin() OR (sid IS NOT NULL AND wams.can_see_student(sid)) OR (kind IN ('urd','dis') AND owner_pid = wams.pid()) OR kind = 'fb'
  OR (kind = 'sub' AND staff_key IS NOT NULL AND staff_key = wams.my_staff_key())));
DROP POLICY IF EXISTS app_upd ON records;
CREATE POLICY app_upd ON records FOR UPDATE TO wams_app
  USING (wams.writable() AND wams.record_visible(kind, sid, staff_key, dept_key, owner_pid)
         AND (kind <> 'sub' OR wams.is_admin() OR staff_key = wams.my_staff_key()))
  WITH CHECK (wams.writable() AND (wams.is_admin() OR (sid IS NOT NULL AND wams.can_see_student(sid)) OR (kind IN ('urd','dis') AND owner_pid = wams.pid())
    OR (kind = 'sub' AND staff_key IS NOT NULL AND staff_key = wams.my_staff_key())));
DROP POLICY IF EXISTS app_del ON records;
CREATE POLICY app_del ON records FOR DELETE TO wams_app
  USING (wams.writable() AND wams.record_visible(kind, sid, staff_key, dept_key, owner_pid)
         AND (kind <> 'sub' OR wams.is_admin() OR staff_key = wams.my_staff_key()));
-- Kinds only the Principal, AP (and IT for Veracross) may write, enforced again here.
DROP POLICY IF EXISTS app_restrict ON records;
CREATE POLICY app_restrict ON records AS RESTRICTIVE FOR ALL TO wams_app
  USING (true)
  WITH CHECK (CASE
    WHEN kind IN ('fin','cfg','arch') THEN wams.is_decider()
    WHEN kind IN ('vx','vxs') THEN wams.is_decider() OR wams.has_role('it')
    ELSE true END);

-- events (append-only): read by audience; insert by anyone related; no update or delete.
DROP POLICY IF EXISTS app_read ON events;
CREATE POLICY app_read ON events FOR SELECT TO wams_app USING (
  wams.is_admin()
  OR (kind = 'al'  AND sid IS NOT NULL AND wams.is_family_of(sid))
  OR (kind = 'msg' AND sid IS NOT NULL AND (wams.is_family_of(sid) OR wams.teaches(sid) OR wams.heads_for(sid)))
  OR (kind = 'wvx' AND sid IS NOT NULL AND wams.is_family_of(sid))
  OR (kind = 'tal' AND staff_key = wams.my_staff_key()));
DROP POLICY IF EXISTS app_ins ON events;
CREATE POLICY app_ins ON events FOR INSERT TO wams_app WITH CHECK (
  wams.writable() AND actor_pid = wams.pid() AND (
    kind IN ('aal','tal')
    OR (kind IN ('log','al') AND sid IS NOT NULL AND wams.can_see_student(sid))
    OR (kind = 'msg' AND sid IS NOT NULL AND (wams.is_family_of(sid) OR wams.teaches(sid) OR wams.heads_for(sid) OR wams.is_admin()))
    OR (kind = 'wvx' AND sid IS NOT NULL AND (wams.is_family_of(sid) OR wams.is_admin()))
    OR (kind = 'vxl' AND (wams.is_decider() OR wams.has_role('it')))));

DROP POLICY IF EXISTS app_read ON settings;
CREATE POLICY app_read ON settings FOR SELECT TO wams_app USING (wams.pid() IS NOT NULL);
DROP POLICY IF EXISTS app_write ON settings;
CREATE POLICY app_write ON settings FOR ALL TO wams_app USING (wams.is_decider() AND wams.writable()) WITH CHECK (wams.is_decider());

DROP POLICY IF EXISTS app_read ON audit_log;
CREATE POLICY app_read ON audit_log FOR SELECT TO wams_app USING (wams.is_admin());
DROP POLICY IF EXISTS app_ins ON audit_log;
CREATE POLICY app_ins ON audit_log FOR INSERT TO wams_app WITH CHECK (true);

DROP POLICY IF EXISTS app_ins ON outbox;
CREATE POLICY app_ins ON outbox FOR INSERT TO wams_app WITH CHECK (wams.pid() IS NOT NULL);
DROP POLICY IF EXISTS app_read ON outbox;
CREATE POLICY app_read ON outbox FOR SELECT TO wams_app USING (wams.has_role('it'));

DROP POLICY IF EXISTS app_read ON sync_runs;
CREATE POLICY app_read ON sync_runs FOR SELECT TO wams_app USING (wams.is_admin());
