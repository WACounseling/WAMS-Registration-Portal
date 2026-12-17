// A student's course requests for next year, worked out the same way the portal shows them:
// teacher recommendation (or the default next course), an approved waiver on top,
// then the elective choices and up to three backup choices.
import { CATALOG } from './model.js';

const LV = { TP: 0, CP: 1, EP: 2, HP: 3 };

export function fitLevel(id, l) {
  const ks = Object.keys(CATALOG[id]?.lv || {}).sort((a, b) => LV[a] - LV[b]);
  if (ks.includes(l)) return l;
  if (!l || l === 'TP') return ks.includes('CP') ? 'CP' : ks[0];
  const lo = ks.filter(k => LV[k] <= LV[l]);
  return lo.length ? lo[lo.length - 1] : ks[0];
}

export function courseNumber(id, l, cfg) {
  const o = cfg?.nums?.[id + '|' + l];
  return o != null && o !== '' ? o : (CATALOG[id]?.lv?.[l] || '');
}

// enrollments: rows for one student (idx, subject, course_name, level, next_course)
// rec: { 'sid|idx': {c,l} }, wv: waiver, el: elective plan
export function requestsFor(sid, enrollments, recs, wv, el, cfg) {
  const out = [];
  for (const e of enrollments) {
    if (!e.next_course || !CATALOG[e.next_course]) continue;
    let c = e.next_course, l = fitLevel(e.next_course, e.level);
    // Rising 9th graders in Literature (not a language) start with no language; language is optional.
    if (e.subject === 'Literature / Language' && CATALOG[e.next_course]?.g === '9' && !/Spanish|French/.test(e.course_name || '')) { c = 'nolang9'; l = ''; }
    const r = recs[sid + '|' + e.idx];
    if (r && r.c && CATALOG[r.c]) { c = r.c; l = r.l ?? l; }
    if (wv && wv.st === 'approved' && wv.i === e.idx && wv.to?.c) { c = wv.to.c; l = wv.to.l; }
    if (CATALOG[c]?.el) continue;          // electives come from the student's choices below
    if (CATALOG[c]?.none) continue;        // no language: nothing to schedule (an extra elective is chosen below)
    out.push({ type: 'Core', course: c, level: l, rank: '' });
  }
  if (el) {
    (el.p || []).forEach((x, k) => { if (x && x.c && CATALOG[x.c]) out.push({ type: 'Elective', course: x.c, level: x.l || '', rank: String(k + 1) }); });
    const alts = (el.alts || (el.alt ? [el.alt] : [])).filter(x => x && x.c && CATALOG[x.c]);
    alts.forEach((x, k) => out.push({ type: 'Alternate', course: x.c, level: x.l || '', rank: String(k + 1) }));
  }
  return out.map(x => ({ ...x, name: CATALOG[x.course].n, number: courseNumber(x.course, x.level, cfg), semester: CATALOG[x.course].t === 'Y' ? 'Year' : 'Semester' }));
}
