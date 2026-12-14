// TEST MODE ONLY. Loads made-up students, parents and registration records so IT can
// try every role before connecting Veracross. The server refuses to load this in production.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { asSystem } from '../db.js';
import { deptOf, rowMeta, STREAM_KINDS, ARRAY_DOC_KINDS, DOC_KINDS } from '../model.js';
import { refreshDerived } from '../derived.js';

export const parentPid = name => 'vc:test-par-' + name.toLowerCase().replace(/[^a-z]+/g, '-');
// Staff who are also parents use one person record, as in Veracross.
const STAFF_PARENTS = { 'Jonathan Lee': 'staff:lee', 'George Westlund': 'staff:westlund' };
export const studentPid = sid => 'vc:test-stu-' + sid;

export async function loadSampleData() {
  if (!config.isTest) throw new Error('Sample data can only be loaded in test mode.');
  const data = JSON.parse(fs.readFileSync(path.join(config.root, 'server', 'testmode', 'sample-data.json'), 'utf8'));
  await asSystem(async q => {
    const done = await q(`SELECT 1 FROM students LIMIT 1`);
    if (done.length) return;
    const areas = Object.fromEntries((await q(`SELECT subject, staff_key FROM elective_areas`)).map(r => [r.subject, r.staff_key]));
    const enrollment = new Map();
    for (const s of data.STU) {
      const pid = studentPid(s.id);
      await q(`INSERT INTO people (pid, kind, first_name, last_name, email, veracross_id) VALUES ($1,'student',$2,$3,$4,$5)`,
        [pid, s.first, s.last, `${s.first}.${s.last}`.toLowerCase().replace(/[^a-z.]/g, '') + '@student.test', 'test-' + s.id]);
      await q(`INSERT INTO students (sid, pid, student_number, grade, homeroom, counselor_key, map_scores) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [s.id, pid, s.num, s.grade, s.hr || '', s.couns, JSON.stringify(s.map || {})]);
      const pars = [s.par, s.par2].filter(Boolean);
      for (const [i, pn] of pars.entries()) {
        const ppid = STAFF_PARENTS[pn] || parentPid(pn);
        const parts = pn.split(' ');
        await q(`INSERT INTO people (pid, kind, first_name, last_name, email, veracross_id) VALUES ($1,'parent',$2,$3,$4,$5) ON CONFLICT (pid) DO NOTHING`,
          [ppid, parts.slice(0, -1).join(' '), parts.slice(-1)[0], pn.toLowerCase().replace(/[^a-z]+/g, '.') + '@family.test', 'test-' + ppid.slice(12)]);
        await q(`INSERT INTO guardians (sid, parent_pid, sort) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [s.id, ppid, i]);
      }
      for (const [i, c] of s.cls.entries()) {
        const dk = deptOf(c.sj, c.n);
        await q(`INSERT INTO enrollments (sid, idx, subject, course_name, level, next_course, staff_key, block, dept_key, grade_s1, grade_s2)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [s.id, i, c.sj, c.n, c.l || '', c.nx || null, c.t === 'staff' ? null : c.t, c.b || '', dk, (s.gr || [])[i] || '', (s.g2 || [])[i] || '']);
        enrollment.set(s.id + '|' + i, { staff_key: c.t === 'staff' ? null : c.t, dept_key: dk });
      }
    }
    // Test sign-in emails for staff.
    await q(`UPDATE people SET email = coalesce(email, replace(pid, 'staff:', '') || '@staff.test') WHERE kind = 'staff'`);
    const ctx = { enrollment: (sid, i) => enrollment.get(sid + '|' + i), electiveAreas: areas, pid: null };
    const S = data.S;
    for (const kind of DOC_KINDS) {
      const v = S[kind];
      if (!v || kind === 'cfg' || kind === 'urd') continue;
      const entries = ARRAY_DOC_KINDS[kind] ? v.map(x => [String(x[ARRAY_DOC_KINDS[kind]]), x]) : Object.entries(v);
      for (const [key, val] of entries) {
        const m = rowMeta(kind, key, val, ctx);
        await q(`INSERT INTO records (kind, rkey, sid, staff_key, dept_key, owner_pid, data, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'sample')`,
          [kind, key, m.sid, m.staff_key, m.dept_key, m.owner_pid, JSON.stringify(val)]);
      }
    }
    if (S.cfg) await q(`UPDATE records SET data = $1 WHERE kind='cfg' AND rkey='cfg'`, [JSON.stringify({ ...S.cfg, size2: 28, practice: true })]);
    for (const [kind, def] of Object.entries(STREAM_KINDS)) {
      const v = S[kind];
      if (!v) continue;
      const groups = def.by === 'none' ? [[null, v]] : Object.entries(v);
      for (const [key, arr] of groups) {
        const list = def.order === 'new-first' ? [...arr].reverse() : arr;
        for (const item of list) {
          await q(`INSERT INTO events (kind, sid, staff_key, data, actor_pid) VALUES ($1,$2,$3,$4,'sample')`,
            [kind, def.by === 'sid' ? key : null, def.by === 'staff' ? key : null, JSON.stringify(item)]);
        }
      }
    }
    for (const [k, v] of Object.entries(S.seen || {})) {
      await q(`INSERT INTO records (kind, rkey, data, updated_by) VALUES ('seen',$1,$2,'sample') ON CONFLICT DO NOTHING`, [k, JSON.stringify(v)]);
    }
    await refreshDerived(q, areas);
  });
}
