// Sending approved plans TO Veracross.
//   VERACROSS_EXPORT_MODE=file (default): writes a CSV in the Course Request import layout
//     (db/veracross-mapping.json > course_requests_out.file_columns) to VERACROSS_EXPORT_DIR.
//     IT loads it with Veracross's Course Request import. Each student is marked Sent.
//   VERACROSS_EXPORT_MODE=api: posts each student's requests to the Veracross API path in the
//     mapping file. Failures are kept with Veracross's error so IT can fix the record and retry.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { asSystem } from '../db.js';
import { requestsFor } from '../plan.js';
import { MAPPING, post } from './client.js';

const today = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const csvCell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                 // keep spreadsheet formulas out
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export async function sendToVeracross(id, { sids = null, retryOnly = false, poster = post } = {}) {
  const work = await asSystem(async q => {
    const studs = await q(`SELECT s.sid, s.student_number, s.grade, p.first_name, p.last_name, p.veracross_id
                           FROM students s JOIN people p ON p.pid = s.pid WHERE s.active ${sids ? 'AND s.sid = ANY($1)' : ''}`, sids ? [sids] : []);
    const recs = await q(`SELECT kind, rkey, sid, data FROM records WHERE kind IN ('fin','vx','vxs','recs','wv','el','cfg')`);
    const enr = await q(`SELECT sid, idx, subject, course_name, level, next_course FROM enrollments`);
    const get = (k, key) => recs.find(r => r.kind === k && r.rkey === key)?.data;
    const cfg = get('cfg', 'cfg') || {};
    const recMap = Object.fromEntries(recs.filter(r => r.kind === 'recs').map(r => [r.rkey, r.data]));
    const out = [];
    for (const s of studs) {
      if (!get('fin', s.sid)) continue;
      const vx = get('vx', s.sid), vxs = get('vxs', s.sid);
      const status = vxs?.st === 'failed' ? 'failed' : vx ? 'sent' : vxs?.st === 'changed' ? 'resend' : 'ready';
      if (status === 'sent') continue;
      if (retryOnly && status !== 'failed') continue;
      const reqs = requestsFor(s.sid, enr.filter(e => e.sid === s.sid), recMap, get('wv', s.sid), get('el', s.sid), cfg);
      out.push({ s, status, reqs, prev: vxs?.prev || null });
    }
    return out;
  });

  const results = { sent: 0, failed: 0, file: null, mode: config.veracrossApi.exportMode };
  const ok = [], bad = [];
  if (config.veracrossApi.exportMode === 'api') {
    for (const w of work) {
      try {
        if (!w.reqs.length) throw new Error('No course requests to send');
        await poster(MAPPING.course_requests_out.api_path, {
          student_id: w.s.veracross_id, school_year: config.schoolYear,
          requests: w.reqs.map(r => ({ course_number: r.number, course_name: r.name, level: r.level, type: r.type, alternate_rank: r.rank || null })),
        });
        ok.push(w);
      } catch (e) { bad.push({ ...w, err: e.message }); }
    }
  } else {
    fs.mkdirSync(config.veracrossApi.exportDir, { recursive: true, mode: 0o750 });
    const cols = MAPPING.course_requests_out.file_columns;
    const lines = [cols.join(',')];
    for (const w of work) {
      if (!w.reqs.length) { bad.push({ ...w, err: 'No course requests to send' }); continue; }
      for (const r of w.reqs) {
        lines.push([w.s.veracross_id || w.s.sid, w.s.student_number, w.s.last_name, w.s.first_name, w.s.grade + 1, r.number, r.name, r.level, r.type, r.rank, r.semester].map(csvCell).join(','));
      }
      ok.push(w);
    }
    if (ok.length) {
      const name = `course-requests-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`;
      fs.writeFileSync(path.join(config.veracrossApi.exportDir, name), lines.join('\r\n') + '\r\n', { mode: 0o640 });
      results.file = name;
    }
  }

  await asSystem(async q => {
    for (const w of ok) {
      await q(`INSERT INTO records (kind, rkey, sid, data, updated_by) VALUES ('vx',$1,$1,$2,$3) ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [w.s.sid, JSON.stringify(today()), id.pid]);
      await q(`DELETE FROM records WHERE kind = 'vxs' AND rkey = $1`, [w.s.sid]);
      await q(`INSERT INTO events (kind, sid, data, actor_pid) VALUES ('log',$1,$2,$3)`, [w.s.sid,
        JSON.stringify({ at: today(), by: id.name, m: `${w.status === 'failed' ? 'Retried and sent' : w.status === 'resend' ? 'Resent' : 'Sent'} course requests to Veracross${results.file ? ' (import file ' + results.file + ')' : ''}` }), id.pid]);
    }
    for (const w of bad) {
      await q(`INSERT INTO records (kind, rkey, sid, data, updated_by) VALUES ('vxs',$1,$1,$2,$3) ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [w.s.sid, JSON.stringify({ st: 'failed', at: today(), err: String(w.err).slice(0, 300), tries: 1, prev: w.prev }), id.pid]);
    }
    if (ok.length || bad.length) {
      await q(`INSERT INTO events (kind, data, actor_pid) VALUES ('vxl',$1,$2)`,
        [JSON.stringify({ at: today(), by: id.name, n: ok.length, re: ok.filter(w => w.status !== 'ready').length, f: bad.length, file: results.file }), id.pid]);
      await q(`INSERT INTO sync_runs (direction, finished_at, ok, summary) VALUES ('out', now(), $1, $2)`,
        [bad.length === 0, JSON.stringify({ by: id.name, sent: ok.length, failed: bad.length, file: results.file, mode: results.mode })]);
    }
  });
  results.sent = ok.length;
  results.failed = bad.length;
  return results;
}
