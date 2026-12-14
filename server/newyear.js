// Start a new school year (Principal or AP): save a read-only archive of this year,
// clear every plan, move the dates forward one year and close registration.
import { asSystem } from './db.js';
import { refreshDerived } from './derived.js';

const nextYr = y => { const a = +String(y).slice(0, 4) + 1; return a + '-' + (a + 1); };
const today = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export async function startNewYear(id, confirm, plans = null, counts = null) {
  return asSystem(async q => {
    const cfg = (await q(`SELECT data FROM records WHERE kind='cfg' AND rkey='cfg'`))[0]?.data || {};
    const yr = cfg.yr || '2026-2027';
    const ny = nextYr(yr);
    if (String(confirm).trim().toUpperCase() !== ('START ' + ny).toUpperCase()) throw new Error(`Type START ${ny} exactly to confirm.`);
    const n = counts || {
      stu: (await q(`SELECT count(*)::int AS n FROM students WHERE active`))[0].n,
      fin: (await q(`SELECT count(*)::int AS n FROM records WHERE kind='fin'`))[0].n,
      wv: (await q(`SELECT count(*)::int AS n FROM records WHERE kind='wv'`))[0].n,
    };
    const arch = { yr, at: today(), by: id.name, n, plans: Array.isArray(plans) ? plans : [] };
    await q(`INSERT INTO records (kind, rkey, data, updated_by) VALUES ('arch',$1,$2,$3)
             ON CONFLICT (kind, rkey) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [yr, JSON.stringify(arch), id.pid]);
    await q(`DELETE FROM records WHERE kind NOT IN ('cfg','arch','urd','dis')`);
    await q(`DELETE FROM events`);
    const dates = Object.fromEntries(Object.entries(cfg.dates || {}).map(([k, v]) => { const [y, m, d] = String(v).split('-'); return [k, `${+y + 1}-${m}-${d}`]; }));
    await q(`UPDATE records SET data = $1, updated_at = now(), updated_by = $2 WHERE kind='cfg' AND rkey='cfg'`, [JSON.stringify({ ...cfg, dates, yr: ny, open: false }), id.pid]);
    await refreshDerived(q);
    return { ok: true, archived: yr, started: ny };
  });
}
