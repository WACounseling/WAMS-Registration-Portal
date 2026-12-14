// Nightly (and on-demand) sync of people and classes FROM Veracross.
// Registration work (recommendations, choices, signatures, waivers) is never overwritten.
import { asSystem } from '../db.js';
import { deptOf } from '../model.js';
import { refreshDerived } from '../derived.js';
import { MAPPING as M, getAll, pick } from './client.js';

const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z]+/g, '');
const norm = n => String(n || '').replace(/^(Boys|Girls)\s+/, '').trim().toLowerCase();

export async function syncFromVeracross({ by = 'Portal', fetcher = getAll } = {}) {
  const run = await asSystem(q => q(`INSERT INTO sync_runs (direction, summary) VALUES ('in', $1) RETURNING id`, [JSON.stringify({ by })]));
  const runId = run[0].id;
  const summary = { by, staff: 0, students: 0, parents: 0, enrollments: 0, deactivated: 0, unmatchedTeachers: [] };
  try {
    const F = (block, rec, f) => pick(rec, M[block].fields[f]);
    const [staffRows, studentRows, relRows, parentRows, classRows, enrRows] = await Promise.all([
      fetcher(M.staff.path, M.staff.query || {}),
      fetcher(M.students.path, M.students.query || {}),
      fetcher(M.relationships.path, M.relationships.query || {}),
      fetcher(M.parents.path, M.parents.query || {}),
      fetcher(M.classes.path, M.classes.query || {}),
      fetcher(M.enrollments.path, M.enrollments.query || {}),
    ]);
    const gradeRows = M.grades_s1.enabled ? await fetcher(M.grades_s1.path, M.grades_s1.query || {}) : [];

    await asSystem(async q => {
      // ---------------------------------------------------------- staff: match the portal's teachers and admins
      const staff = await q(`SELECT s.staff_key, s.display_name, s.pid, p.email FROM staff s JOIN people p ON p.pid = s.pid`);
      const staffByVc = new Map();
      await q(`DELETE FROM staff_roles WHERE source = 'veracross'`);
      for (const r of staffRows) {
        const vid = String(F('staff', r, 'id'));
        const email = F('staff', r, 'email') || null;
        const name = `${F('staff', r, 'first_name') || ''} ${F('staff', r, 'last_name') || ''}`.trim();
        let s = staff.find(x => x.email && email && x.email.toLowerCase() === email.toLowerCase()) || staff.find(x => slug(x.display_name) === slug(name));
        const roles = [].concat(F('staff', r, 'roles') || []).map(x => (typeof x === 'string' ? x : x?.description || x?.name)).map(x => M.staff.role_map[x]).filter(Boolean);
        if (!s && !roles.length) continue;
        if (!s) {
          let key = slug(F('staff', r, 'last_name')) || 'staff' + vid;
          while (staff.some(x => x.staff_key === key)) key += vid.slice(-2);
          const pid = 'vc:' + vid;
          await q(`INSERT INTO people (pid, kind, first_name, last_name, email, veracross_id) VALUES ($1,'staff',$2,$3,$4,$5)
                   ON CONFLICT (pid) DO UPDATE SET first_name=$2, last_name=$3, email=$4, active=true`, [pid, F('staff', r, 'first_name') || '', F('staff', r, 'last_name') || '', email, vid]);
          await q(`INSERT INTO staff (staff_key, pid, display_name) VALUES ($1,$2,$3) ON CONFLICT (staff_key) DO NOTHING`, [key, pid, name]);
          s = { staff_key: key, display_name: name, pid, email };
          staff.push(s);
        } else {
          await q(`UPDATE people SET veracross_id = $2, email = coalesce($3, email), active = true, updated_at = now() WHERE pid = $1`, [s.pid, vid, email]);
        }
        staffByVc.set(vid, s);
        for (const role of new Set(roles)) {
          if (role === 'dept_head') continue;   // department is set in the portal (Settings > Roles)
          await q(`INSERT INTO staff_roles (pid, role, scope, source) VALUES ($1,$2,'', 'veracross') ON CONFLICT DO NOTHING`, [s.pid, role]);
        }
        summary.staff++;
      }

      // ---------------------------------------------------------- students
      const counselors = await q(`SELECT s.staff_key, r.scope FROM effective_roles r JOIN staff s ON s.pid = r.pid WHERE r.role = 'counselor'`);
      const seenStudents = new Set();
      for (const r of studentRows) {
        const grade = +F('students', r, 'grade');
        if (!M.grades.includes(grade)) continue;
        const lf = M.school_level_filter;
        if (lf && lf.field && r[lf.field] != null && !lf.values.includes(r[lf.field])) continue;
        const vid = String(F('students', r, 'id'));
        const sid = 'S' + vid;
        const pid = 'vc:' + vid;
        const first = F('students', r, 'preferred_name') || F('students', r, 'first_name') || '';
        await q(`INSERT INTO people (pid, kind, first_name, last_name, email, veracross_id) VALUES ($1,'student',$2,$3,$4,$5)
                 ON CONFLICT (pid) DO UPDATE SET first_name=$2, last_name=$3, email=$4, active=true, updated_at=now()`,
          [pid, first, F('students', r, 'last_name') || '', F('students', r, 'email') || null, vid]);
        const couns = counselors.find(c => c.scope === String(grade))?.staff_key || '';
        await q(`INSERT INTO students (sid, pid, student_number, grade, homeroom, counselor_key) VALUES ($1,$2,$3,$4,$5,$6)
                 ON CONFLICT (sid) DO UPDATE SET student_number=$3, grade=$4, homeroom=$5, counselor_key=$6, active=true, updated_at=now()`,
          [sid, pid, String(F('students', r, 'student_number') || vid), grade, String(F('students', r, 'homeroom') || ''), couns]);
        seenStudents.add(vid);
        summary.students++;
      }
      const gone = await q(`UPDATE students SET active = false WHERE active AND NOT (substr(sid, 2) = ANY($1)) RETURNING sid`, [[...seenStudents]]);
      summary.deactivated = gone.length;

      // ---------------------------------------------------------- parents and guardians
      const parentsById = new Map(parentRows.map(p => [String(F('parents', p, 'id')), p]));
      const okRel = new Set(M.relationships.parent_relationships);
      await q(`DELETE FROM guardians WHERE substr(sid, 2) = ANY($1)`, [[...seenStudents]]);
      for (const r of relRows) {
        const st = String(F('relationships', r, 'student_id'));
        if (!seenStudents.has(st)) continue;
        const rel = F('relationships', r, 'relationship');
        if (rel && !okRel.has(rel)) continue;
        const portal = F('relationships', r, 'portal_access');
        if (portal === false) continue;
        const parId = String(F('relationships', r, 'parent_id'));
        const pr = parentsById.get(parId);
        const sign = F('relationships', r, 'can_sign');
        const ppid = staffByVc.get(parId)?.pid || 'vc:' + parId;   // staff who are also parents keep one record
        if (!staffByVc.has(parId)) {
          await q(`INSERT INTO people (pid, kind, first_name, last_name, email, veracross_id) VALUES ($1,'parent',$2,$3,$4,$5)
                   ON CONFLICT (pid) DO UPDATE SET first_name=$2, last_name=$3, email=$4, active=true, updated_at=now()`,
            [ppid, pr ? F('parents', pr, 'first_name') || '' : '', pr ? F('parents', pr, 'last_name') || '' : '', pr ? F('parents', pr, 'email') || null : null, parId]);
        }
        await q(`INSERT INTO guardians (sid, parent_pid, relationship, can_view, can_sign) VALUES ($1,$2,$3,true,$4)
                 ON CONFLICT (sid, parent_pid) DO UPDATE SET relationship=$3, can_sign=$4`,
          ['S' + st, ppid, rel || 'Parent', sign === false ? false : true]);
        summary.parents++;
      }

      // ---------------------------------------------------------- classes and enrollments (keep each class's position)
      const classes = new Map(classRows.map(c => [String(F('classes', c, 'id')), c]));
      const prog = await q(`SELECT subject, course_name, next_course FROM course_progression`);
      const nextOf = (subject, name) => (prog.find(p => p.subject === subject && norm(p.course_name) === norm(name)) || prog.find(p => norm(p.course_name) === norm(name)))?.next_course || null;
      const grades = new Map(gradeRows.map(g => [String(F('grades_s1', g, 'student_id')) + '|' + String(F('grades_s1', g, 'class_id')), F('grades_s1', g, 'grade')]));
      const byStudent = new Map();
      for (const e of enrRows) {
        const st = String(F('enrollments', e, 'student_id'));
        if (!seenStudents.has(st)) continue;
        const c = classes.get(String(F('enrollments', e, 'class_id')));
        if (!c) continue;
        (byStudent.get(st) || byStudent.set(st, []).get(st)).push({ c, classId: String(F('enrollments', e, 'class_id')) });
      }
      for (const [st, list] of byStudent) {
        const sid = 'S' + st;
        const existing = await q(`SELECT idx, subject, course_name FROM enrollments WHERE sid = $1`, [sid]);
        const used = new Set();
        let nextIdx = existing.length ? Math.max(...existing.map(x => x.idx)) + 1 : 0;
        for (const { c, classId } of list) {
          const subject = F('classes', c, 'subject') || '';
          const name = F('classes', c, 'course_name') || F('classes', c, 'name') || '';
          const teacher = staffByVc.get(String(F('classes', c, 'teacher_id')));
          if (!teacher) summary.unmatchedTeachers.push(String(F('classes', c, 'teacher_id')));
          const keep = existing.find(x => !used.has(x.idx) && x.subject === subject && norm(x.course_name) === norm(name)) || existing.find(x => !used.has(x.idx) && x.subject === subject);
          const idx = keep ? keep.idx : nextIdx++;
          used.add(idx);
          await q(`INSERT INTO enrollments (sid, idx, subject, course_name, level, next_course, staff_key, block, section_id, dept_key, grade_s1)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                   ON CONFLICT (sid, idx) DO UPDATE SET subject=$3, course_name=$4, level=$5, next_course=coalesce(enrollments.next_course, $6),
                     staff_key=$7, block=$8, section_id=$9, dept_key=$10, grade_s1=coalesce(nullif($11,''), enrollments.grade_s1)`,
            [sid, idx, subject, name, F('classes', c, 'level') || '', nextOf(subject, name), teacher?.staff_key || null,
             String(F('classes', c, 'block') || ''), classId, deptOf(subject, name), grades.get(st + '|' + classId) || '']);
          summary.enrollments++;
        }
        // Classes the student no longer takes: removed only if nothing was recorded against them.
        for (const x of existing) if (!used.has(x.idx)) {
          const rec = await q(`SELECT 1 FROM records WHERE kind IN ('recs','dc') AND rkey = $1`, [sid + '|' + x.idx]);
          if (!rec.length) await q(`DELETE FROM enrollments WHERE sid = $1 AND idx = $2`, [sid, x.idx]);
        }
      }
      summary.unmatchedTeachers = [...new Set(summary.unmatchedTeachers)].slice(0, 50);
      await refreshDerived(q);
      await q(`UPDATE sync_runs SET finished_at = now(), ok = true, summary = $2 WHERE id = $1`, [runId, JSON.stringify(summary)]);
    });
    return summary;
  } catch (e) {
    await asSystem(q => q(`UPDATE sync_runs SET finished_at = now(), ok = false, error = $2 WHERE id = $1`, [runId, String(e.message).slice(0, 1000)]));
    throw e;
  }
}
