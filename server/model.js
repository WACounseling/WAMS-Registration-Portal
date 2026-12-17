// Shared definitions: record kinds, how each row is tied to a teacher or department,
// reference data (staff, departments, sections, catalog) and loading it into the database.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const seedDir = path.join(config.root, 'db', 'seed');
export const REFERENCE = JSON.parse(fs.readFileSync(path.join(seedDir, 'reference.json'), 'utf8'));
export const CATALOG = JSON.parse(fs.readFileSync(path.join(seedDir, 'catalog.json'), 'utf8'));

// Document kinds: one database row per key, replaced on save.
//   keyed by student: el ap wv fin un vx vxs mapov grov
//   keyed by 'sid|idx' (one class): recs dc
//   keyed by 'sid|course': er
//   keyed by id with a student: rq pfc
//   keyed by request id, tied to one class: sr (department head review of a student level request
//     that does not match the teacher's recommendation; data carries sid and i)
//   other: sub (class submission, key teacher|block|grade), rml, urd (per user), cfg, fb, arch
export const DOC_KINDS = ['recs', 'sub', 'el', 'er', 'ap', 'wv', 'fin', 'un', 'dc', 'vx', 'vxs', 'rml', 'urd', 'cfg', 'mapov', 'grov', 'rq', 'pfc', 'fb', 'arch', 'sr'];
// Array kinds in the browser that are stored one row per element (element has an id).
export const ARRAY_DOC_KINDS = { rq: 'id', pfc: 'id', fb: 'id', arch: 'yr' };
// Append-only streams. Browser arrays; each new element becomes an events row.
//   order: 'new-first' arrays are built with unshift, 'old-first' with push.
export const STREAM_KINDS = {
  log: { by: 'sid', order: 'new-first' },
  al: { by: 'sid', order: 'new-first' },
  msg: { by: 'sid', order: 'old-first' },
  wvx: { by: 'sid', order: 'old-first' },
  tal: { by: 'staff', order: 'new-first' },
  aal: { by: 'none', order: 'new-first' },
  vxl: { by: 'none', order: 'new-first' },
};
// Browser-only or server-managed keys that are never accepted from the browser.
export const IGNORED_KINDS = ['p', 'ui', 'lang', 'spread', 'impBy', 'impRet', 'tour', 'acc', 'vlog', 'seen'];

export const DEPTS = REFERENCE.departments;

export function deptOf(subject, courseName = '') {
  for (const d of DEPTS) {
    if (!d.subjects.includes(subject)) continue;
    if (d.name_include && !new RegExp(d.name_include).test(courseName)) continue;
    if (d.name_exclude && new RegExp(d.name_exclude).test(courseName)) continue;
    return d.dept_key;
  }
  return null;
}

export function courseDept(courseId) {
  const c = CATALOG[courseId];
  return c ? deptOf(c.sj, c.n) : null;
}

// The teacher who approves requests for an elective (band, orchestra, choir, art, dance).
export function areaTeacher(courseId, electiveAreas) {
  const c = CATALOG[courseId];
  if (!c || c.adm) return null;
  return electiveAreas[c.sj] || null;
}

// Which student, teacher and department a document row belongs to.
export function rowMeta(kind, key, data, ctx) {
  const m = { sid: null, staff_key: null, dept_key: null, owner_pid: null };
  if (['el', 'ap', 'wv', 'fin', 'un', 'vx', 'vxs', 'mapov', 'grov'].includes(kind)) m.sid = key;
  else if (kind === 'recs' || kind === 'dc') {
    const [sid, idx] = key.split('|');
    m.sid = sid;
    const e = ctx.enrollment(sid, +idx);
    if (e) { m.staff_key = e.staff_key; m.dept_key = e.dept_key; }
  } else if (kind === 'er') {
    const [sid, c] = key.split('|');
    m.sid = sid;
    m.staff_key = areaTeacher(c, ctx.electiveAreas);
    m.dept_key = courseDept(c);
  } else if (kind === 'rq') {
    m.sid = data?.sid || null;
    const to = String(data?.to || '');
    if (to.startsWith('t:')) m.staff_key = to.slice(2);
    if (data?.sid != null && data?.i != null) {
      const e = ctx.enrollment(data.sid, +data.i);
      if (e) m.dept_key = e.dept_key;
    }
  } else if (kind === 'sr') {
    m.sid = data?.sid || null;
    if (data?.sid != null && data?.i != null) {
      const e = ctx.enrollment(data.sid, +data.i);
      if (e) { m.staff_key = e.staff_key; m.dept_key = e.dept_key; }
    }
  } else if (kind === 'pfc') m.sid = data?.sid || null;
  else if (kind === 'sub') m.staff_key = key.split('|')[0];
  else if (kind === 'urd') m.owner_pid = ctx.pid;
  return m;
}

// Load staff, departments, roles, sections and the course progression (idempotent).
export async function seedReference(q) {
  const R = REFERENCE;
  for (const d of R.departments) {
    await q(`INSERT INTO departments (dept_key, name, subjects, name_include, name_exclude, elective_area)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (dept_key) DO UPDATE SET name=$2, subjects=$3, name_include=$4, name_exclude=$5, elective_area=$6`,
      [d.dept_key, d.name, d.subjects, d.name_include, d.name_exclude, d.elective_area]);
  }
  const split = n => { const p = n.trim().split(/\s+/); return [p.slice(0, -1).join(' '), p.slice(-1)[0]]; };
  for (const s of R.staff) {
    const pid = 'staff:' + s.staff_key;
    const [f, l] = split(s.display_name);
    await q(`INSERT INTO people (pid, kind, first_name, last_name) VALUES ($1,'staff',$2,$3) ON CONFLICT (pid) DO NOTHING`, [pid, f, l]);
    await q(`INSERT INTO staff (staff_key, pid, display_name, department, room, map_measures) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (staff_key) DO UPDATE SET display_name=$3, department=$4, room=$5, map_measures=$6`,
      [s.staff_key, pid, s.display_name, s.department, s.room, JSON.stringify(s.map_measures)]);
    await q(`INSERT INTO staff_roles (pid, role, scope, source, note) VALUES ($1,'teacher','', 'override', 'Initial setup: 2026-27 teaching schedule')
             ON CONFLICT DO NOTHING`, [pid]);
  }
  for (const a of R.admins) {
    const pid = 'staff:' + a.admin_key;
    const [f, l] = split(a.display_name);
    await q(`INSERT INTO people (pid, kind, first_name, last_name, email) VALUES ($1,'staff',$2,$3,$4) ON CONFLICT (pid) DO NOTHING`, [pid, f, l, a.email || null]);
    await q(`INSERT INTO staff (staff_key, pid, display_name, department) VALUES ($1,$2,$3,'Administration')
             ON CONFLICT (staff_key) DO UPDATE SET display_name=$3`, [a.admin_key, pid, a.display_name]);
    await q(`INSERT INTO staff_roles (pid, role, scope, source, note) VALUES ($1,$2,$3,'override','Initial setup')
             ON CONFLICT DO NOTHING`, [pid, a.role, a.scope || '']);
  }
  for (const d of R.departments) {
    await q(`INSERT INTO staff_roles (pid, role, scope, source, note) VALUES ($1,'dept_head',$2,'override','Initial setup')
             ON CONFLICT DO NOTHING`, ['staff:' + d.head_staff_key, d.dept_key]);
  }
  for (const [subject, staffKey] of Object.entries(R.elective_areas)) {
    await q(`INSERT INTO elective_areas (subject, staff_key) VALUES ($1,$2) ON CONFLICT (subject) DO UPDATE SET staff_key=$2`, [subject, staffKey]);
  }
  for (const s of R.sections) {
    const subj = subjectForSection(s.course_name);
    await q(`INSERT INTO sections (section_id, staff_key, block, grades, course_name, level, cap, subject, dept_key)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (section_id) DO NOTHING`,
      [s.section_id, s.staff_key, s.block, s.grades, s.course_name, s.level || '', s.cap, subj, subj ? deptOf(subj, s.course_name) : null]);
  }
  for (const p of R.course_progression) {
    await q(`INSERT INTO course_progression (subject, course_name, next_course) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [p.subject, p.course_name, p.next_course]);
  }
  const has = await q(`SELECT 1 FROM records WHERE kind='cfg' AND rkey='cfg'`);
  if (!has.length) {
    await q(`INSERT INTO records (kind, rkey, data, updated_by) VALUES ('cfg','cfg',$1,'setup')`, [JSON.stringify(DEFAULT_CFG)]);
  }
}

const SUBJECT_BY_COURSE = new Map(REFERENCE.course_progression.map(p => [p.course_name, p.subject]));
function subjectForSection(name) {
  if (SUBJECT_BY_COURSE.has(name)) return SUBJECT_BY_COURSE.get(name);
  const n = name.replace(/^(Boys|Girls) /, '{G} ');
  for (const [k, v] of SUBJECT_BY_COURSE) if (k.replace(/^(Boys|Girls) /, '{G} ') === n) return v;
  if (/English/.test(name)) return 'English';
  if (/Algebra|Geometry|Math/.test(name)) return 'Math';
  if (/Science|Biology|Physical Science/.test(name)) return 'Science';
  if (/History|Social|Civics/.test(name)) return 'Social Studies';
  if (/Spanish|French|Literature|Latin/.test(name)) return 'Literature / Language';
  return '';
}

export const DEFAULT_CFG = {
  dates: { recs: '2026-12-04', el: '2026-12-18', par: '2027-01-08', wv: '2027-01-08', fin: '2027-01-22' },
  open: true,
  size: 18,
  size2: 28,
  off: {},
  nums: {},
  auto: { on: true, days: [7, 2] },
  yr: '2026-2027',
  vxAuto: false,
  practice: true,
};
