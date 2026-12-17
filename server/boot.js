// Builds the data a signed-in person's browser receives. Every query runs as that
// person (row-level security), and a second pass removes fields their role must not see.
import { asUser } from './db.js';
import { CATALOG, DOC_KINDS, ARRAY_DOC_KINDS, STREAM_KINDS, courseDept, areaTeacher } from './model.js';
import { config } from './config.js';
import { pkey } from './identity.js';

const ROLE_LABEL = { principal: 'Principal', assistant_principal: 'Assistant Principal', it: 'IT support' };
const ord = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');

export async function buildBoot(id, { viewAs = null } = {}) {
  const who = viewAs || id;                 // whose view to build
  const ctx = { pid: who.pid, readonly: !!viewAs };
  return asUser(ctx, async q => {
    // ---------------------------------------------------------------- reference
    const staffRows = await q(`SELECT s.staff_key, s.display_name, s.department, s.room, s.map_measures, s.pid, p.email
                               FROM staff s LEFT JOIN people p ON p.pid = s.pid ORDER BY s.staff_key`);
    const roleRows = await q(`SELECT pid, role, scope FROM effective_roles`);
    const rolesOf = pid => roleRows.filter(r => r.pid === pid);
    const TEA = {};
    const ADM = {};
    for (const s of staffRows) {
      const rs = rolesOf(s.pid);
      if (rs.some(r => r.role === 'teacher' || r.role === 'dept_head')) {
        TEA[s.staff_key] = { n: s.display_name, d: s.department, rm: s.room, m: s.map_measures || [] };
      }
      for (const r of rs) {
        if (r.role === 'principal' && !ADM.principal) ADM.principal = { n: s.display_name, r: 'Principal', dec: 1 };
        if (r.role === 'assistant_principal' && !ADM.ap) ADM.ap = { n: s.display_name, r: 'Assistant Principal', dec: 1 };
        if (r.role === 'counselor') ADM[s.staff_key] = { n: s.display_name, r: r.scope ? `${ord(+r.scope)} grade counselor` : 'Counselor', g: r.scope ? +r.scope : undefined, e: s.email || '' };
      }
    }
    ADM.it = { n: who.isIt ? who.name : 'IT Help Desk', r: 'IT support', it: 1 };
    const deps = await q(`SELECT * FROM departments ORDER BY dept_key`);
    const HEADS = {};
    for (const d of deps) {
      const h = roleRows.find(r => r.role === 'dept_head' && r.scope === d.dept_key);
      const hs = h && staffRows.find(s => s.pid === h.pid);
      HEADS[d.dept_key] = {
        n: hs ? hs.display_name : '', d: d.name, sj: d.subjects[0], t: hs ? hs.staff_key : '',
        ...(d.elective_area ? { sjs: d.subjects, el: 1 } : {}),
        ...(d.name_include ? { inc: d.name_include } : {}), ...(d.name_exclude ? { exc: d.name_exclude } : {}),
      };
    }
    const AREA_T = Object.fromEntries((await q(`SELECT subject, staff_key FROM elective_areas`)).map(r => [r.subject, r.staff_key]));
    const SEC = (await q(`SELECT staff_key, block, grades, course_name, level, cap FROM sections ORDER BY section_id`))
      .map(s => ({ t: s.staff_key, b: s.block, g: s.grades, n: s.course_name, l: s.level, cap: s.cap }));

    // ---------------------------------------------------------------- students (row-level security decides which)
    const studs = await q(`SELECT s.sid, s.student_number, s.grade, s.homeroom, s.counselor_key, s.map_scores, s.flags,
                                  p.first_name, p.last_name
                           FROM students s JOIN people p ON p.pid = s.pid WHERE s.active ORDER BY p.last_name, p.first_name`);
    const enr = await q(`SELECT * FROM enrollments ORDER BY sid, idx`);
    const gu = await q(`SELECT g.sid, g.parent_pid, g.can_sign, g.sort, p.first_name, p.last_name, p.email
                        FROM guardians g JOIN people p ON p.pid = g.parent_pid WHERE g.can_view ORDER BY g.sid, g.sort`);
    const STU = [];
    const PARENTS = {};
    for (const s of studs) {
      const mine = enr.filter(e => e.sid === s.sid);
      const n = mine.length ? Math.max(...mine.map(e => e.idx)) + 1 : 0;
      const cls = [], gr = [], g2 = [];
      for (let i = 0; i < n; i++) {
        const e = mine.find(x => x.idx === i);
        if (e) {
          cls.push({ sj: e.subject, n: e.course_name, l: e.level, nx: e.next_course, g: s.grade, t: e.staff_key || 'staff', b: e.block });
          gr.push(e.grade_s1); g2.push(e.grade_s2);
        } else {
          // A class this person may not see (for example another teacher's class).
          cls.push({ sj: '', n: '', l: '', nx: null, g: s.grade, t: '', b: '', hidden: 1 });
          gr.push(''); g2.push('');
        }
      }
      const ps = gu.filter(g => g.sid === s.sid);
      const name = `${s.first_name} ${s.last_name}`;
      STU.push({
        id: s.sid, first: s.first_name, last: s.last_name, name, num: s.student_number, grade: s.grade, hr: s.homeroom,
        par: ps[0] ? `${ps[0].first_name} ${ps[0].last_name}` : '', ...(ps[1] ? { par2: `${ps[1].first_name} ${ps[1].last_name}` } : {}),
        couns: s.counselor_key, cls, map: s.map_scores || {}, gr, g2, ...(s.flags || {}),
      });
      for (const g of ps) {
        const k = pkey(g.parent_pid);
        PARENTS[k] = PARENTS[k] || { n: `${g.first_name} ${g.last_name}`, kids: [], e: (who.isAdmin || g.parent_pid === who.pid) ? g.email || '' : '' };
        PARENTS[k].kids.push(s.sid);
      }
    }
    const visible = new Set(STU.map(s => s.id));

    // ---------------------------------------------------------------- records and streams
    const S = {};
    for (const k of DOC_KINDS) S[k] = ARRAY_DOC_KINDS[k] ? [] : {};
    for (const k of Object.keys(STREAM_KINDS)) S[k] = STREAM_KINDS[k].by === 'none' ? [] : {};
    const recs = await q(`SELECT kind, rkey, sid, staff_key, dept_key, data FROM records`);
    let dismissed = new Set();
    for (const r of recs) {
      if (r.kind === 'dis') { if (r.rkey === who.pid) dismissed = new Set(r.data.ids || []); continue; }
      if (r.kind === 'urd') { if (r.rkey === who.pid) S.urd = r.data; continue; }
      if (r.kind === 'cfg') { S.cfg = r.data; continue; }
      if (r.kind === 'elpick' || r.kind === 'seen') continue;
      if (!(r.kind in S)) continue;
      if (ARRAY_DOC_KINDS[r.kind]) S[r.kind].push(r.data);
      else S[r.kind][r.rkey] = r.data;
    }
    S.rq.sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
    S.arch.sort((a, b) => String(b.yr).localeCompare(String(a.yr)));
    const evs = await q(`SELECT id, kind, sid, staff_key, data, created_at FROM events ORDER BY id`);
    for (const e of evs) {
      const def = STREAM_KINDS[e.kind];
      if (!def || dismissed.has(String(e.id))) continue;
      const item = { ...e.data, _id: String(e.id) };
      let arr;
      if (def.by === 'none') arr = S[e.kind];
      else {
        const key = def.by === 'sid' ? e.sid : e.staff_key;
        if (key == null) continue;
        arr = (S[e.kind][key] = S[e.kind][key] || []);
      }
      if (def.order === 'new-first') arr.unshift(item); else arr.push(item);
    }
    S.seen = {};
    if (id.isAdmin && !viewAs) {
      for (const r of await q(`SELECT rkey, data FROM records WHERE kind='seen'`)) S.seen[r.rkey] = r.data;
      S.acc = (await q(`SELECT at, actor_name, action, sid, detail FROM audit_log
                        WHERE sid IS NOT NULL AND action IN ('view','change') ORDER BY id DESC LIMIT 3000`))
        .map(a => ({ at: new Date(a.at).toLocaleString('en-US'), who: a.actor_name, role: a.detail?.role || '', sid: a.sid, m: a.detail?.m || '', t: a.action === 'view' ? 'Viewed' : 'Changed' }));
      S.vlog = (await q(`SELECT at, actor_name, detail FROM audit_log WHERE action='view_as_start' ORDER BY id DESC LIMIT 200`))
        .map(a => ({ by: a.actor_name, as: a.detail?.as || '', at: new Date(a.at).toLocaleString('en-US') }));
    } else { S.acc = []; S.vlog = []; }

    // MAP and grade imports (Settings > Import) apply on top of the Veracross values.
    for (const s of STU) {
      const mo = S.mapov[s.id];
      if (mo) for (const [k, v] of Object.entries(mo)) if (s.map[k]) Object.assign(s.map[k], { w: v.w, p: v.p });
      const go = S.grov[s.id];
      if (go) for (const [i, v] of Object.entries(go)) if (s.cls[i] && !s.cls[i].hidden) { s.gr[i] = v[0]; s.g2[i] = v[1]; }
    }

    // ---------------------------------------------------------------- field-level redaction
    const isAdmin = who.isAdmin;
    const familySids = new Set([...(who.guardianOf || []), ...(who.studentSid ? [who.studentSid] : [])]);
    const myDepts = new Set(who.headDepts || []);
    const myKey = who.staffKey;
    if (!isAdmin) {
      for (const [k, r] of Object.entries(S.recs)) {
        const sid = k.split('|')[0];
        if (familySids.has(sid) && !ownsRow(k, r)) { const { int, ...rest } = r; S.recs[k] = rest; }
      }
      for (const [k, d] of Object.entries(S.dc)) {
        const sid = k.split('|')[0];
        if (familySids.has(sid) && !ownsRow(k)) { const { cm, scm, via, sig, ...rest } = d; S.dc[k] = rest; }
      }
      for (const [k, f] of Object.entries(S.fin)) { const { cm, ...rest } = f; S.fin[k] = rest; }
      // Teachers and department heads see only the electives in their own area or department.
      for (const [sid, el] of Object.entries(S.el)) {
        if (familySids.has(sid)) continue;
        const keep = c => (myKey && areaTeacher(c, AREA_T) === myKey) || myDepts.has(courseDept(c));
        S.el[sid] = {
          plan: el.plan,
          p: (el.p || []).map(x => (x && x.c && keep(x.c) ? x : null)),
          alts: (el.alts || (el.alt ? [el.alt] : [])).filter(x => x && x.c && keep(x.c)),
          sub: el.sub || null,
        };
      }
      // Nobody but staff sees which staff member approved what inside wv.log.
      for (const [sid, w] of Object.entries(S.wv)) if (familySids.has(sid) && w.log) S.wv[sid] = { ...w, log: w.log.map(({ cm, ...x }) => x) };
      // Department head and admin comments on a student request are for staff only.
      for (const [k, x] of Object.entries(S.sr || {})) if (familySids.has(x.sid)) { const { cm, scm, via, ...rest } = x; S.sr[k] = rest; }
    }
    function ownsRow(k) {
      const [sid, idx] = k.split('|');
      const e = enr.find(x => x.sid === sid && x.idx === +idx);
      return !!e && ((myKey && e.staff_key === myKey) || myDepts.has(e.dept_key));
    }

    for (const k of Object.keys(S)) if (S[k] && typeof S[k] === 'object' && !Array.isArray(S[k]) && k.length <= 5) {
      // Keep only rows for students this person can see (defence in depth on top of RLS).
      if (['recs', 'dc', 'er'].includes(k)) for (const key of Object.keys(S[k])) if (!visible.has(key.split('|')[0])) delete S[k][key];
      if (k === 'sr') for (const key of Object.keys(S[k])) if (!visible.has(S[k][key]?.sid)) delete S[k][key];
    }

    return {
      me: {
        pid: id.pid, name: id.name, personas: viewAs ? viewAs.personas : id.personas,
        adminPersona: (id.personas || []).find(p => p.startsWith('adm:')) || null,
        viewAs: viewAs ? { pid: viewAs.pid, name: viewAs.name } : null,
        isAdmin: id.isAdmin, isDecider: id.isDecider, isIt: id.isIt,
      },
      school: { name: config.schoolName, year: config.schoolYear, helpEmail: config.helpEmail, helpPhone: config.helpPhone, mode: config.mode },
      TEA, ADM, HEADS, AREA_T, SEC, STU, PARENTS, S,
      today: new Date().toISOString().slice(0, 10),
    };
  });
}

export { ROLE_LABEL, CATALOG };
