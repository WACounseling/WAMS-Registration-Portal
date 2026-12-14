// Derived rows that drive access: which department and elective-area teacher each
// elective pick belongs to, then a rebuild of wams.student_access.
import { courseDept, areaTeacher } from './model.js';

export async function refreshDerived(q, areas, sids = null) {
  if (!areas) areas = Object.fromEntries((await q(`SELECT subject, staff_key FROM elective_areas`)).map(r => [r.subject, r.staff_key]));
  if (sids) await q(`DELETE FROM records WHERE kind = 'elpick' AND sid = ANY($1)`, [sids]);
  else await q(`DELETE FROM records WHERE kind = 'elpick'`);
  const els = sids ? await q(`SELECT rkey, data FROM records WHERE kind = 'el' AND rkey = ANY($1)`, [sids])
                   : await q(`SELECT rkey, data FROM records WHERE kind = 'el'`);
  for (const r of els) {
    const ids = [...(r.data.p || []).map(x => x && x.c), ...((r.data.alts || (r.data.alt ? [r.data.alt] : [])).map(x => x && x.c))].filter(Boolean);
    for (const c of new Set(ids)) {
      await q(`INSERT INTO records (kind, rkey, sid, staff_key, dept_key, data, updated_by) VALUES ('elpick',$1,$2,$3,$4,'{}','system')
               ON CONFLICT DO NOTHING`, [r.rkey + '|' + c, r.rkey, areaTeacher(c, areas), courseDept(c)]);
    }
  }
  await q(`SELECT wams.refresh_access()`);
}
