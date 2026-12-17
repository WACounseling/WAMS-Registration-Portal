// Saving changes from the browser.
// The browser sends what changed after each action:
//   changes:  [{ k: kind, key, v: newValue | null }]       document records
//   adds:     [{ k: kind, key, items: [...] }]             new entries in append-only streams
//   dismiss:  [{ k: kind, ids: [...] }]                     entries this person hid (notifications)
// Everything is checked (policy.js), written as the signed-in person (row-level security),
// then the server applies its own follow-on rules (reopening a signed plan, access updates)
// and records an audit entry. The whole save is one transaction: all or nothing.
import { asSystem, asUser } from './db.js';
import { makeChecker } from './policy.js';
import { rowMeta, DOC_KINDS, ARRAY_DOC_KINDS, STREAM_KINDS, CATALOG } from './model.js';
import { refreshDerived } from './derived.js';
import { queueEmail } from './mail.js';

const MAX_CHANGES = 2000;
const MAX_BODY_CHARS = 2_000_000;

export class SaveError extends Error {
  constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; }
}

const today = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export async function saveChanges(id, body, meta = {}) {
  if (meta.readonly) throw new SaveError(403, 'View as is read only.');
  const changes = Array.isArray(body?.changes) ? body.changes : [];
  const adds = Array.isArray(body?.adds) ? body.adds : [];
  const dismiss = Array.isArray(body?.dismiss) ? body.dismiss : [];
  if (changes.length + adds.length > MAX_CHANGES) throw new SaveError(413, 'Too many changes at once.');
  if (JSON.stringify(body).length > MAX_BODY_CHARS) throw new SaveError(413, 'This change is too large.');
  for (const c of changes) {
    if (!DOC_KINDS.includes(c?.k) || typeof c.key !== 'string' || c.key.length > 200) throw new SaveError(400, `Unknown record ${c?.k}.`);
  }
  for (const a of adds) {
    if (!STREAM_KINDS[a?.k] || !Array.isArray(a.items) || a.items.length > 200) throw new SaveError(400, `Unknown list ${a?.k}.`);
  }

  // Normalise keys: array kinds are keyed by their id; urd is always the signed-in person's own.
  for (const c of changes) {
    if (c.k === 'urd') c.key = id.pid;
    if (ARRAY_DOC_KINDS[c.k] && c.v && String(c.v[ARRAY_DOC_KINDS[c.k]]) !== c.key) throw new SaveError(400, 'Record id does not match.');
  }

  // ------------------------------------------------------------ facts for checking (read as the system)
  const sids = new Set();
  for (const c of changes) {
    const m = ['rq', 'pfc', 'sr'].includes(c.k) ? (c.v || {}).sid : c.key.split('|')[0];
    if (m && !['sub', 'cfg', 'urd', 'rml', 'fb', 'arch'].includes(c.k)) sids.add(m);
  }
  for (const a of adds) if (STREAM_KINDS[a.k].by === 'sid') sids.add(a.key);
  let facts = await loadFacts(id, [...sids], changes);
  // A deleted request or review names its student only in the saved row: load that student too.
  let more = false;
  for (const c of changes) if (['rq', 'pfc', 'sr'].includes(c.k) && !c.v) {
    const o = facts.old(c.k, c.key);
    if (o?.sid && !sids.has(o.sid)) { sids.add(o.sid); more = true; }
  }
  if (more) facts = await loadFacts(id, [...sids], changes);

  const { rules, streams } = makeChecker(id, facts);
  const writes = [];
  const rejected = [];
  for (const c of changes) {
    const old = facts.old(c.k, c.key);
    if (JSON.stringify(old ?? null) === JSON.stringify(c.v ?? null)) continue;
    const r = rules[c.k] ? rules[c.k](c.key, c.v ?? null, old) : (c.k === 'urd' ? 'allow' : 'Not allowed.');
    if (r === 'allow') writes.push({ ...c, old });
    else if (r !== 'drop') rejected.push({ k: c.k, key: c.key, why: r });
  }
  const inserts = [];
  for (const a of adds) {
    for (const item of a.items) {
      if (!item || typeof item !== 'object') continue;
      const r = streams[a.k](a.key, item);
      if (r === 'allow') { const { _id, ...rest } = item; inserts.push({ k: a.k, key: a.key, data: rest }); }
      else if (r !== 'drop') rejected.push({ k: a.k, key: a.key, why: r });
    }
  }
  if (rejected.length) throw new SaveError(403, rejected[0].why, rejected);

  // ------------------------------------------------------------ write as the signed-in person
  let refresh = false;
  await asUser({ pid: id.pid }, async q => {
    for (const w of writes) {
      const m = rowMeta(w.k, w.key, w.v || w.old, { ...facts.ctx, pid: id.pid });
      if (w.v === null || w.v === undefined) {
        await q(`DELETE FROM records WHERE kind = $1 AND rkey = $2`, [w.k, w.key]);
      } else {
        const rows = await q(`INSERT INTO records (kind, rkey, sid, staff_key, dept_key, owner_pid, data, updated_at, updated_by)
                              VALUES ($1,$2,$3,$4,$5,$6,$7, now(), $8)
                              ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data, sid = EXCLUDED.sid,
                                staff_key = EXCLUDED.staff_key, dept_key = EXCLUDED.dept_key, updated_at = now(), updated_by = EXCLUDED.updated_by
                              RETURNING kind`,
          [w.k, w.key, m.sid, m.staff_key, m.dept_key, m.owner_pid, JSON.stringify(w.v), id.pid]);
        if (!rows.length) throw new SaveError(403, 'Not allowed.');
      }
    }
    for (const e of inserts) {
      const def = STREAM_KINDS[e.k];
      await q(`INSERT INTO events (kind, sid, staff_key, data, actor_pid) VALUES ($1,$2,$3,$4,$5)`,
        [e.k, def.by === 'sid' ? e.key : null, def.by === 'staff' ? e.key : null, JSON.stringify(e.data), id.pid]);
    }
    for (const d of dismiss) {
      const ids = (Array.isArray(d.ids) ? d.ids : []).map(String).slice(0, 500);
      if (!ids.length) continue;
      const cur = (await q(`SELECT data FROM records WHERE kind = 'dis' AND rkey = $1`, [id.pid]))[0]?.data?.ids || [];
      const all = [...new Set([...cur, ...ids])].slice(-5000);
      await q(`INSERT INTO records (kind, rkey, owner_pid, data, updated_by) VALUES ('dis', $1, $1, $2, $1)
               ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [id.pid, JSON.stringify({ ids: all })]);
    }
    // Audit: one entry for the save, one per student changed (shown in the access log).
    const touched = [...new Set([...writes.map(w => rowMeta(w.k, w.key, w.v || w.old, facts.ctx).sid), ...inserts.filter(e => STREAM_KINDS[e.k].by === 'sid').map(e => e.key)].filter(Boolean))];
    await q(`INSERT INTO audit_log (actor_pid, actor_name, as_pid, action, detail, ip) VALUES ($1,$2,NULL,'save',$3,$4)`,
      [id.pid, id.name, JSON.stringify({ cmd: String(body.cmd || '').slice(0, 40), kinds: [...new Set(writes.map(w => w.k).concat(inserts.map(e => e.k)))], students: touched.length }), meta.ip || null]);
    for (const sid of touched.slice(0, 200)) {
      const msg = inserts.find(e => e.k === 'log' && e.key === sid)?.data?.m || `Updated ${[...new Set(writes.filter(w => rowMeta(w.k, w.key, w.v || w.old, facts.ctx).sid === sid).map(w => w.k))].join(', ')}`;
      await q(`INSERT INTO audit_log (actor_pid, actor_name, action, sid, detail, ip) VALUES ($1,$2,'change',$3,$4,$5)`,
        [id.pid, id.name, sid, JSON.stringify({ m: msg, role: meta.persona || '' }), meta.ip || null]);
    }

    // ---------------------------------------------------------- the server's own follow-on rules
    await q('SET LOCAL ROLE wams_sync');
    const reopened = new Set();
    for (const w of writes) {
      if (w.k === 'recs' && !id.isAdmin) {
        const changed = (w.old?.c ?? null) !== (w.v?.c ?? null) || (w.old?.l ?? null) !== (w.v?.l ?? null);
        const sid = w.key.split('|')[0];
        if (changed && !reopened.has(sid) && await reopenIfSigned(q, sid, id,
          `${id.name} changed a recommendation after you signed. Please review the plan and sign again.`)) { reopened.add(sid); refresh = true; }
      }
      if (w.k === 'er' && !id.isAdmin && w.v?.st === 'declined') {
        const sid = w.key.split('|')[0];
        const el = (await q(`SELECT data FROM records WHERE kind='el' AND rkey=$1`, [sid]))[0]?.data;
        if (el) await q(`UPDATE records SET data = $2, updated_at = now() WHERE kind='el' AND rkey=$1`, [sid, JSON.stringify({ ...el, sub: null })]);
        await q(`INSERT INTO records (kind, rkey, sid, data, updated_by) VALUES ('un',$1,$1,'1',$2) ON CONFLICT (kind, rkey) DO UPDATE SET data='1'`, [sid, id.pid]);
        if (!reopened.has(sid)) await reopenIfSigned(q, sid, id, null);
        reopened.add(sid); refresh = true;
      }
    }
    const derivedSids = [...new Set(writes.filter(w => ['el', 'er', 'rq'].includes(w.k)).map(w => w.k === 'rq' ? (w.v || w.old)?.sid : w.key.split('|')[0]).filter(Boolean))];
    if (derivedSids.length) await refreshDerived(q, facts.ctx.electiveAreas, derivedSids);

    // Email: family notifications and teacher notifications.
    for (const e of inserts) {
      if (e.k === 'al') {
        const to = await q(`SELECT DISTINCT p.email FROM guardians g JOIN people p ON p.pid = g.parent_pid WHERE g.sid = $1 AND g.can_view AND p.email IS NOT NULL`, [e.key]);
        for (const r of to) await queueEmail(q, r.email, 'Course registration update', e.data.m);
      }
      if (e.k === 'tal') {
        const to = await q(`SELECT p.email FROM staff s JOIN people p ON p.pid = s.pid WHERE s.staff_key = $1 AND p.email IS NOT NULL`, [e.key]);
        for (const r of to) await queueEmail(q, r.email, 'Course registration update', e.data.m);
      }
    }
  });
  return { ok: true, refresh, saved: writes.length + inserts.length };
}

// After a change to a signed plan: ask the family to sign again, undo final approval,
// and mark the plan as needing to be resent to Veracross.
export async function reopenIfSigned(q, sid, id, alertText) {
  const ap = (await q(`SELECT data FROM records WHERE kind='ap' AND rkey=$1`, [sid]))[0]?.data;
  if (!ap || ap.st !== 'approved') return false;
  await q(`UPDATE records SET data = $2, updated_at = now(), updated_by = $3 WHERE kind='ap' AND rkey=$1`, [sid, JSON.stringify({ ...ap, st: 'reapprove' }), id.pid]);
  await q(`DELETE FROM records WHERE kind='fin' AND rkey=$1`, [sid]);
  const vx = (await q(`SELECT data FROM records WHERE kind='vx' AND rkey=$1`, [sid]))[0]?.data;
  if (vx) {
    await q(`DELETE FROM records WHERE kind='vx' AND rkey=$1`, [sid]);
    await q(`INSERT INTO records (kind, rkey, sid, data, updated_by) VALUES ('vxs',$1,$1,$2,$3)
             ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data`, [sid, JSON.stringify({ st: 'changed', at: today(), prev: vx }), id.pid]);
  }
  if (alertText) await q(`INSERT INTO events (kind, sid, data, actor_pid) VALUES ('al',$1,$2,$3)`, [sid, JSON.stringify({ m: alertText, at: today() }), id.pid]);
  await q(`INSERT INTO events (kind, sid, data, actor_pid) VALUES ('log',$1,$2,$3)`,
    [sid, JSON.stringify({ at: today(), by: 'Portal', m: 'Plan reopened after a change; a parent needs to sign again' }), id.pid]);
  return true;
}

async function loadFacts(id, sids, changes) {
  return asSystem(async q => {
    const enr = sids.length ? await q(`SELECT sid, idx, staff_key, dept_key FROM enrollments WHERE sid = ANY($1)`, [sids]) : [];
    const fins = sids.length ? await q(`SELECT rkey FROM records WHERE kind='fin' AND rkey = ANY($1)`, [sids]) : [];
    const access = await q(`SELECT sid, reason FROM student_access WHERE pid = $1`, [id.pid]);
    const areasRows = await q(`SELECT subject, staff_key FROM elective_areas`);
    const staffKeys = new Set((await q(`SELECT staff_key FROM staff`)).map(r => r.staff_key));
    const famSids = [...new Set([...(id.guardianOf || []), ...(id.studentSid ? [id.studentSid] : [])])];
    const famTeachers = famSids.length ? new Set((await q(`SELECT DISTINCT staff_key FROM enrollments WHERE sid = ANY($1) AND staff_key IS NOT NULL`, [famSids])).map(r => r.staff_key)) : new Set();
    areasRows.forEach(r => famSids.length && famTeachers.add(r.staff_key));
    const keys = changes.map(c => [c.k, c.key]);
    const oldRows = keys.length ? await q(`SELECT kind, rkey, data FROM records WHERE (kind || '|' || rkey) = ANY($1)`, [keys.map(([k, r]) => k + '|' + r)]) : [];
    const oldMap = new Map(oldRows.map(r => [r.kind + '|' + r.rkey, r.data]));
    const enrMap = new Map(enr.map(e => [e.sid + '|' + e.idx, e]));
    const areas = Object.fromEntries(areasRows.map(r => [r.subject, r.staff_key]));
    return {
      old: (k, key) => oldMap.get(k + '|' + key) ?? null,
      enrollment: (sid, i) => enrMap.get(sid + '|' + i) || null,
      fin: sid => fins.some(f => f.rkey === sid),
      canSee: sid => id.isAdmin || access.some(a => a.sid === sid),
      teaches: sid => access.some(a => a.sid === sid && a.reason === 'teacher'),
      headOf: sid => access.some(a => a.sid === sid && a.reason === 'dept_head'),
      staffExists: k => staffKeys.has(k),
      familyTeacher: k => famTeachers.has(k),
      areas,
      ctx: { enrollment: (sid, i) => enrMap.get(sid + '|' + i) || null, electiveAreas: areas },
    };
  });
}

export { CATALOG };
