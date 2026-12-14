// TEST MODE ONLY: pick a sample person instead of signing in with Veracross.
// Never registered in production (server/index.js only loads this file when WAMS_MODE=test).
import crypto from 'node:crypto';
import { config } from '../config.js';
import { asSystem } from '../db.js';
import { startSession } from '../auth.js';

const H = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function testSignInRoutes(app) {
  if (!config.isTest) throw new Error('Test sign-in is only available in test mode.');

  app.get('/test/signin', async (req, res, next) => {
    try {
      req.session.tcsrf = req.session.tcsrf || crypto.randomBytes(16).toString('hex');
      const rows = await asSystem(q => q(`
        SELECT p.pid, p.first_name || ' ' || p.last_name AS name, p.kind,
               coalesce((SELECT string_agg(r.role || CASE WHEN r.scope <> '' THEN ' (' || r.scope || ')' ELSE '' END, ', ') FROM effective_roles r WHERE r.pid = p.pid), '') AS roles,
               (SELECT string_agg(sp.first_name, ' and ') FROM guardians g JOIN students s ON s.sid = g.sid JOIN people sp ON sp.pid = s.pid WHERE g.parent_pid = p.pid) AS kids,
               (SELECT grade FROM students s WHERE s.pid = p.pid) AS grade
        FROM people p WHERE p.active ORDER BY p.kind, p.last_name, p.first_name`));
      const groups = [
        ['Administration', r => /principal|counselor|it\b/.test(r.roles)],
        ['Department heads', r => /dept_head/.test(r.roles)],
        ['Teachers', r => r.kind === 'staff' && /teacher/.test(r.roles) && !/dept_head/.test(r.roles)],
        ['Parents and guardians (sample)', r => r.kind === 'parent' || (r.kind === 'staff' && r.kids)],
        ['Students (sample)', r => r.kind === 'student'],
      ];
      const nxt = H(req.query.next || '/');
      const body = groups.map(([g, f]) => {
        const list = rows.filter(f);
        return `<details${g === 'Administration' ? ' open' : ''}><summary>${H(g)} (${list.length})</summary><div class="ppl">${list.map(r => `
          <form method="post" action="/test/signin"><input type="hidden" name="t" value="${req.session.tcsrf}"><input type="hidden" name="pid" value="${H(r.pid)}"><input type="hidden" name="next" value="${nxt}">
          <button type="submit"><b>${H(r.name)}</b><span>${H(r.kind === 'student' ? `Student · grade ${r.grade}` : g.startsWith('Parents') ? `Parent of ${r.kids}` : r.roles.replace(/_/g, ' '))}</span></button></form>`).join('')}</div></details>`;
      }).join('');
      await new Promise(ok => req.session.save(ok));
      res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test sign-in</title>
<link rel="stylesheet" href="/static/landing.css"><style>
.tbar{background:#fff4d6;border-bottom:1px solid #c99a2e;padding:10px 0;font-size:14px}details{background:#fff;border:1px solid var(--line);border-radius:12px;margin:12px 0;padding:12px 16px}
summary{font-weight:700;cursor:pointer}.ppl{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;margin-top:10px}
.ppl button{width:100%;text-align:left;font:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer;display:flex;flex-direction:column}
.ppl button:hover{border-color:var(--red)}.ppl span{font-size:13px;color:var(--mut)}</style></head><body>
<div class="tbar"><div class="wrap"><b>Test environment.</b> Sample people only. In production, everyone signs in through Veracross and this page does not exist.</div></div>
<main class="wrap" style="padding-top:24px;padding-bottom:40px"><h1 style="font-size:30px">Choose a person to sign in as</h1>${body}</main></body></html>`);
    } catch (e) { next(e); }
  });

  app.post('/test/signin', async (req, res, next) => {
    try {
      if (!req.body?.t || req.body.t !== req.session.tcsrf) return res.status(403).send('Expired. Go back and try again.');
      const pid = String(req.body.pid || '');
      const ok = await asSystem(q => q(`SELECT 1 FROM people WHERE pid = $1 AND active`, [pid]));
      if (!ok.length) return res.status(404).send('Unknown person.');
      await startSession(req, pid);
      const nx = String(req.body.next || '/');
      res.redirect(nx.startsWith('/') && !nx.startsWith('//') ? nx : '/');
    } catch (e) { next(e); }
  });
}
