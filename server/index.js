// WAMS Course Registration Portal: web server.
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, checkConfig } from './config.js';
import { initDb, migrate, asSystem, asUser } from './db.js';
import { seedReference } from './model.js';
import { sessionMiddleware, authRoutes, requireAuth, csrfCheck, audit, currentUser } from './auth.js';
import { buildBoot } from './boot.js';
import { saveChanges, SaveError } from './save.js';
import { loadIdentity, unpkey } from './identity.js';
import { renderLanding, renderNoAccess, renderSignedOut } from './landing.js';
import { sendToVeracross } from './veracross/export.js';
import { syncFromVeracross } from './veracross/sync.js';
import { startNewYear } from './newyear.js';
import { startJobs } from './jobs.js';

export async function createApp() {
  checkConfig();
  await initDb();
  if (config.isTest) {
    await migrate();
    await asSystem(q => seedReference(q));
    const { loadSampleData } = await import('./testmode/load.js');
    await loadSampleData();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy === '0' ? false : +config.trustProxy || config.trustProxy);

  // Each page gets a fresh nonce so only our own inline script can run.
  app.use((req, res, next) => { res.locals.nonce = crypto.randomBytes(16).toString('base64'); next(); });
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`, 'https://cdnjs.cloudflare.com'],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", ...(config.oidc.issuer ? [new URL(config.oidc.issuer).origin] : [])],
        baseUri: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'same-origin' },
  }));
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '8mb' }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(sessionMiddleware());

  const authLimit = rateLimit({ windowMs: 15 * 60e3, limit: 100, standardHeaders: 'draft-7', legacyHeaders: false });
  const apiLimit = rateLimit({ windowMs: 60e3, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false });
  app.use('/auth', authLimit);
  app.use('/api', apiLimit);

  app.get('/health', (req, res) => res.json({ ok: true, mode: config.mode }));
  app.use('/static', express.static(path.join(config.root, 'public', 'static'), { maxAge: '1h' }));
  app.get('/favicon.svg', (req, res) => res.sendFile(path.join(config.root, 'public', 'static', 'favicon.svg')));

  authRoutes(app);
  if (config.isTest) (await import('./testmode/signin.js')).testSignInRoutes(app);

  app.get('/no-access', (req, res) => res.status(403).type('html').send(renderNoAccess(res.locals.nonce)));
  app.get('/signed-out', (req, res) => res.type('html').send(renderSignedOut(res.locals.nonce)));

  // ------------------------------------------------------------ pages
  app.get('/', requireAuth('page'), async (req, res, next) => {
    try {
      const boot = await buildBoot(req.identity, { viewAs: req.viewAs });
      res.type('html').send(renderLanding(boot, req.identity, res.locals.nonce, req.query.lang === 'es' ? 'es' : 'en'));
    } catch (e) { next(e); }
  });
  const appHtml = fs.readFileSync(path.join(config.root, 'public', 'app.html'), 'utf8');
  app.get('/app', requireAuth('page'), (req, res) => {
    res.type('html').send(appHtml.replace(/<script>/g, `<script nonce="${res.locals.nonce}">`));
  });

  // ------------------------------------------------------------ API
  const api = express.Router();
  api.use(requireAuth('api'));
  api.use(csrfCheck);

  api.get('/boot', async (req, res, next) => {
    try {
      const boot = await buildBoot(req.identity, { viewAs: req.viewAs });
      boot.csrf = req.session.csrf;
      if (req.viewAsMeta) boot.me.viewAsMeta = { persona: req.viewAsMeta.persona, reason: req.viewAsMeta.reason };
      res.json(boot);
    } catch (e) { next(e); }
  });

  api.post('/save', async (req, res) => {
    try {
      const out = await saveChanges(req.identity, req.body, { readonly: !!req.viewAs, ip: req.ip, persona: String(req.get('x-wams-persona') || '') });
      res.json(out);
    } catch (e) {
      if (e instanceof SaveError) return res.status(e.status).json({ error: e.message, detail: e.detail });
      console.error('save failed', e);
      res.status(500).json({ error: 'The change could not be saved. Please try again.' });
    }
  });

  // Staff opened a student record: recorded in the access log.
  api.post('/viewed', async (req, res) => {
    const sid = String(req.body?.sid || '');
    if (!sid || req.viewAs) return res.json({ ok: true });
    const ok = await asUser({ pid: req.identity.pid }, q => q(`SELECT wams.can_see_student($1) AS ok`, [sid]));
    if (ok[0]?.ok && (req.identity.isAdmin || req.identity.staffKey)) {
      await audit(req.identity.pid, 'view', { m: String(req.body?.m || 'Opened the student record').slice(0, 200), role: String(req.get('x-wams-persona') || '') }, req, { sid });
    }
    res.json({ ok: true });
  });

  // View as (read only). Counselors, the Principal, the AP and IT.
  api.post('/view-as', async (req, res) => {
    const id = req.identity;
    if (!id.isAdmin) return res.status(403).json({ error: 'Only administrators and IT can use View as.' });
    const persona = String(req.body?.persona || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (!reason) return res.status(400).json({ error: 'Please give a reason (for example, the help desk ticket number).' });
    const [k, key] = persona.split(':');
    const pid = await asSystem(async q => {
      if (k === 'stu') return (await q(`SELECT pid FROM students WHERE sid = $1`, [key]))[0]?.pid;
      if (k === 'par') return (await q(`SELECT pid FROM people WHERE pid = $1 AND kind <> 'student'`, [unpkey(key)]))[0]?.pid;
      if (k === 'tea') return (await q(`SELECT pid FROM staff WHERE staff_key = $1`, [key]))[0]?.pid;
      if (k === 'head') return (await q(`SELECT pid FROM effective_roles WHERE role = 'dept_head' AND scope = $1 LIMIT 1`, [key]))[0]?.pid;
      return null;
    });
    if (!pid) return res.status(404).json({ error: 'That person was not found.' });
    const target = await loadIdentity(pid);
    if (!target || target.isAdmin) return res.status(403).json({ error: 'View as is only for students, families and teachers.' });
    req.session.viewAs = { pid, persona, reason, at: Date.now() };
    await audit(id.pid, 'view_as_start', { as: `${target.name} (${persona.split(':')[0]})`, reason }, req, { asPid: pid });
    res.json({ ok: true });
  });
  api.post('/view-as/end', async (req, res) => {
    if (req.session.viewAs) await audit(req.identity.pid, 'view_as_end', {}, req, { asPid: req.session.viewAs.pid });
    delete req.session.viewAs;
    res.json({ ok: true });
  });

  // Veracross: send approved plans; sync data in now.
  api.post('/veracross/send', async (req, res) => {
    const id = req.identity;
    if (req.viewAs || !(id.isDecider || id.isIt)) return res.status(403).json({ error: 'Only IT, the Principal and the AP can send to Veracross.' });
    try {
      const out = await sendToVeracross(id, { sids: Array.isArray(req.body?.sids) ? req.body.sids.map(String) : null, retryOnly: !!req.body?.retryOnly });
      await audit(id.pid, 'veracross_send', out, req);
      res.json(out);
    } catch (e) { console.error(e); res.status(502).json({ error: 'Veracross could not be reached: ' + e.message }); }
  });
  api.post('/veracross/sync', async (req, res) => {
    const id = req.identity;
    if (req.viewAs || !(id.isDecider || id.isIt)) return res.status(403).json({ error: 'Only IT, the Principal and the AP can run a sync.' });
    try {
      const out = await syncFromVeracross({ by: id.name });
      await audit(id.pid, 'veracross_sync', out, req);
      res.json(out);
    } catch (e) { console.error(e); res.status(502).json({ error: 'Sync failed: ' + e.message }); }
  });
  api.get('/veracross/runs', async (req, res) => {
    if (!req.identity.isAdmin) return res.status(403).json({ error: 'Not allowed.' });
    res.json(await asUser({ pid: req.identity.pid }, q => q(`SELECT id, started_at, finished_at, direction, ok, summary, error FROM sync_runs ORDER BY id DESC LIMIT 30`)));
  });

  // Roles: Veracross roles plus portal overrides (Settings > Roles). Principal, AP and IT.
  api.get('/roles', async (req, res) => {
    if (!(req.identity.isDecider || req.identity.isIt)) return res.status(403).json({ error: 'Not allowed.' });
    const rows = await asUser({ pid: req.identity.pid }, q => q(`
      SELECT p.pid, p.first_name || ' ' || p.last_name AS name, p.email, s.staff_key,
             coalesce(json_agg(json_build_object('role', r.role, 'scope', r.scope, 'source', r.source, 'active', r.active, 'note', r.note))
                      FILTER (WHERE r.role IS NOT NULL), '[]') AS roles
      FROM people p LEFT JOIN staff s ON s.pid = p.pid LEFT JOIN staff_roles r ON r.pid = p.pid
      WHERE p.kind = 'staff' AND p.active GROUP BY p.pid, p.first_name, p.last_name, p.email, s.staff_key ORDER BY p.last_name, p.first_name`));
    const depts = await asUser({ pid: req.identity.pid }, q => q(`SELECT dept_key, name FROM departments ORDER BY name`));
    res.json({ people: rows, depts });
  });
  api.post('/roles', async (req, res) => {
    const id = req.identity;
    if (req.viewAs || !(id.isDecider || id.isIt)) return res.status(403).json({ error: 'Only the Principal, AP or IT can change roles.' });
    const { pid, role, scope = '', active } = req.body || {};
    const ROLES = ['teacher', 'dept_head', 'counselor', 'principal', 'assistant_principal', 'it'];
    if (!ROLES.includes(role) || typeof pid !== 'string' || typeof active !== 'boolean') return res.status(400).json({ error: 'Invalid role change.' });
    if (role === 'dept_head' && !scope) return res.status(400).json({ error: 'Choose the department.' });
    if (role === 'counselor' && !['7', '8'].includes(String(scope))) return res.status(400).json({ error: 'Choose the grade.' });
    if (pid === id.pid && !active && ['principal', 'assistant_principal', 'it'].includes(role)) return res.status(400).json({ error: 'You cannot remove your own administrator role.' });
    try {
      await asUser({ pid: id.pid }, q => q(`INSERT INTO staff_roles (pid, role, scope, source, active, note, updated_by, updated_at)
                                           VALUES ($1,$2,$3,'override',$4,$5,$6, now())
                                           ON CONFLICT (pid, role, scope, source) DO UPDATE SET active = EXCLUDED.active, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [pid, role, String(scope), active, active ? 'Added in the portal' : 'Removed in the portal', id.pid]));
      await asSystem(q => q(`SELECT wams.refresh_access()`));
      await audit(id.pid, 'role_change', { pid, role, scope, active }, req);
      res.json({ ok: true });
    } catch (e) { res.status(403).json({ error: 'Not allowed.' }); }
  });

  // Start a new school year (Principal and AP).
  api.post('/new-year', async (req, res) => {
    const id = req.identity;
    if (req.viewAs || !id.isDecider) return res.status(403).json({ error: 'Only the Principal or AP can start a new school year.' });
    try {
      const out = await startNewYear(id, String(req.body?.confirm || ''), Array.isArray(req.body?.plans) ? req.body.plans : null, req.body?.n || null);
      await audit(id.pid, 'new_year', out, req);
      res.json(out);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.use('/api', api);

  app.use((req, res) => res.status(404).type('text').send('Not found'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (req.path.startsWith('/api')) return res.status(500).json({ error: 'Something went wrong. Please try again.' });
    res.status(500).type('text').send('Something went wrong. Please try again, or contact ' + config.helpEmail + '.');
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  createApp().then(app => {
    app.listen(config.port, () => {
      console.log(`WAMS registration portal (${config.mode} mode) listening on port ${config.port}`);
      if (config.isTest) console.log(`Test sign-in: ${config.baseUrl}/test/signin`);
    });
    startJobs();
  }).catch(e => { console.error(e.message || e); process.exit(1); });
}

export { currentUser };
