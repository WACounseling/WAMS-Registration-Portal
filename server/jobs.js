// Scheduled work: sending queued email, the nightly Veracross sync, and automatic reminders.
import { config } from './config.js';
import { asSystem } from './db.js';
import { sendQueued, queueEmail } from './mail.js';
import { syncFromVeracross } from './veracross/sync.js';

const AUTOD = { on: true, days: [7, 3, 1], stu: true, par: true, tea: true };
const fmt = d => new Date(d + 'T00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const todayLong = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let lastDaily = '';

export function startJobs() {
  setInterval(() => sendQueued().catch(e => console.error('email', e.message)), 60e3);
  setInterval(() => daily().catch(e => console.error('daily jobs', e.message)), 5 * 60e3);
}

async function daily() {
  const now = new Date();
  const day = ymd(now);
  if (lastDaily === day) return;
  if (now.getHours() === config.veracrossApi.syncHour && config.veracrossApi.base) {
    lastDaily = day;
    try { await syncFromVeracross({ by: 'Nightly sync' }); } catch (e) { console.error('nightly sync', e.message); }
  }
  if (now.getHours() >= 7) await automaticReminders(now);
}

// Same rules as the Completion tab: reminders go out a set number of days before each due date.
export async function automaticReminders(now = new Date()) {
  return asSystem(async q => {
    const cfg = (await q(`SELECT data FROM records WHERE kind='cfg' AND rkey='cfg'`))[0]?.data || {};
    const A = { ...AUTOD, ...(cfg.auto || {}) };
    if (!A.on || cfg.open === false) return 0;
    const done = (await q(`SELECT data FROM records WHERE kind='rml' AND rkey='auto'`))[0]?.data || {};
    const today = ymd(now);
    let n = 0;
    for (const [type, k, who] of [['t', 'recs', 'tea'], ['s', 'el', 'stu'], ['f', 'par', 'par']]) {
      if (!A[who] || !cfg.dates?.[k]) continue;
      const due = new Date(cfg.dates[k] + 'T12:00:00');
      const hit = A.days.some(d => { const x = new Date(due); x.setDate(x.getDate() - d); return ymd(x) === today; });
      if (!hit || done[type + '|' + today]) continue;
      done[type + '|' + today] = true;
      const by = 'Automatic reminder';
      if (type === 't') {
        const rows = await q(`SELECT e.staff_key, e.course_name, e.level, e.block, s.grade FROM enrollments e JOIN students s USING (sid)
                              WHERE s.active AND e.next_course IS NOT NULL AND e.staff_key IS NOT NULL`);
        const subs = new Set((await q(`SELECT rkey FROM records WHERE kind='sub'`)).map(r => r.rkey));
        const byT = new Map();
        for (const r of rows) if (!subs.has(`${r.staff_key}|${r.block}|${r.grade}`)) (byT.get(r.staff_key) || byT.set(r.staff_key, new Set()).get(r.staff_key)).add(r.course_name + (r.level ? ' ' + r.level : ''));
        for (const [t, set] of byT) {
          const m = `Reminder from ${by}: please submit recommendations for ${[...set].join(', ')} (due ${fmt(cfg.dates.recs)}).`;
          await q(`INSERT INTO events (kind, staff_key, data, actor_pid) VALUES ('tal',$1,$2,'system')`, [t, JSON.stringify({ m, at: todayLong() })]);
          const em = (await q(`SELECT p.email FROM staff s JOIN people p ON p.pid = s.pid WHERE s.staff_key = $1`, [t]))[0]?.email;
          if (em) await queueEmail(q, em, 'Reminder: course recommendations', m);
          n++;
        }
      } else {
        const studs = await q(`SELECT s.sid, p.first_name, p.email FROM students s JOIN people p ON p.pid = s.pid WHERE s.active`);
        const el = new Map((await q(`SELECT rkey, data FROM records WHERE kind='el'`)).map(r => [r.rkey, r.data]));
        const ap = new Map((await q(`SELECT rkey, data FROM records WHERE kind='ap'`)).map(r => [r.rkey, r.data]));
        for (const s of studs) {
          const sub = el.get(s.sid)?.sub;
          let m = null;
          if (type === 's' && !sub) m = `Reminder from ${by}: please choose and submit electives by ${fmt(cfg.dates.el)}.`;
          if (type === 'f' && sub && ap.get(s.sid)?.st !== 'approved') m = `Reminder from ${by}: please review and sign ${s.first_name}'s plan by ${fmt(cfg.dates.par)}.`;
          if (!m) continue;
          await q(`INSERT INTO events (kind, sid, data, actor_pid) VALUES ('al',$1,$2,'system')`, [s.sid, JSON.stringify({ m, at: todayLong() })]);
          await q(`INSERT INTO events (kind, sid, data, actor_pid) VALUES ('log',$1,$2,'system')`, [s.sid, JSON.stringify({ at: todayLong(), by, m: type === 's' ? 'Sent an electives reminder' : 'Sent a signature reminder' })]);
          const to = type === 's' ? (s.email ? [s.email] : []) : (await q(`SELECT p.email FROM guardians g JOIN people p ON p.pid = g.parent_pid WHERE g.sid = $1 AND p.email IS NOT NULL`, [s.sid])).map(r => r.email);
          for (const e of to) await queueEmail(q, e, type === 's' ? 'Reminder: choose your electives' : 'Reminder: sign the course plan', m);
          n++;
        }
      }
    }
    await q(`INSERT INTO records (kind, rkey, data, updated_by) VALUES ('rml','auto',$1,'system') ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data`, [JSON.stringify(done)]);
    return n;
  });
}
