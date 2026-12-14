// Sign-in through Veracross single sign-on (OpenID Connect, authorization code + PKCE).
// Families, students and staff are usually already signed in to Veracross, so the
// redirect completes without a password prompt. Anyone not signed in to Veracross
// is sent to the Veracross sign-in page first.
import session from 'express-session';
import crypto from 'node:crypto';
import { config } from './config.js';
import { asSystem } from './db.js';
import { findPerson, loadIdentity } from './identity.js';
import { renderSignInProblem } from './landing.js';

let oidcClient = null;

async function getClient() {
  if (oidcClient) return oidcClient;
  const { Issuer } = await import('openid-client');
  const issuer = await Issuer.discover(config.oidc.issuer);
  oidcClient = new issuer.Client({
    client_id: config.oidc.clientId,
    client_secret: config.oidc.clientSecret,
    redirect_uris: [config.baseUrl + '/auth/callback'],
    response_types: ['code'],
  });
  return oidcClient;
}

// ---------------------------------------------------------------- session store in PostgreSQL
class DbStore extends session.Store {
  get(sid, cb) {
    asSystem(q => q(`SELECT sess FROM sessions WHERE sid = $1 AND expire > now()`, [sid]))
      .then(r => cb(null, r[0] ? (typeof r[0].sess === 'string' ? JSON.parse(r[0].sess) : r[0].sess) : null), cb);
  }
  set(sid, sess, cb) {
    const exp = new Date(Date.now() + config.sessionMaxHours * 3600e3);
    asSystem(q => q(`INSERT INTO sessions (sid, sess, expire) VALUES ($1,$2,$3)
                     ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`, [sid, JSON.stringify(sess), exp]))
      .then(() => cb && cb(null), e => cb && cb(e));
  }
  destroy(sid, cb) {
    asSystem(q => q(`DELETE FROM sessions WHERE sid = $1`, [sid])).then(() => cb && cb(null), e => cb && cb(e));
  }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}

export function sessionMiddleware() {
  return session({
    name: 'wams.sid',
    store: new DbStore(),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: config.sessionIdleMinutes * 60e3,
    },
  });
}

// Signed-in check with idle and absolute time limits.
export function currentUser(req) {
  const u = req.session?.user;
  if (!u) return null;
  const now = Date.now();
  if (now - u.signedInAt > config.sessionMaxHours * 3600e3) return null;
  return u;
}

export function requireAuth(kind = 'page') {
  return async (req, res, next) => {
    const u = currentUser(req);
    if (!u) {
      if (kind === 'api') return res.status(401).json({ error: 'Your session ended. Please sign in again.', signIn: '/auth/login' });
      return res.redirect('/auth/login?next=' + encodeURIComponent(req.originalUrl));
    }
    try {
      const id = await loadIdentity(u.pid);
      if (!id || !id.personas.length) {
        req.session.destroy(() => {});
        return kind === 'api' ? res.status(403).json({ error: 'Your account does not have access.' }) : res.redirect('/no-access');
      }
      req.identity = id;
      if (req.session.viewAs) {
        req.viewAs = await loadIdentity(req.session.viewAs.pid);
        req.viewAsMeta = req.session.viewAs;
      }
      next();
    } catch (e) { next(e); }
  };
}

const safeNext = n => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

export function authRoutes(app) {
  app.get('/auth/login', async (req, res, next) => {
    try {
      if (config.isTest) return res.redirect('/test/signin?next=' + encodeURIComponent(safeNext(req.query.next)));
      const { generators } = await import('openid-client');
      const client = await getClient();
      const state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
      req.session.oidc = { state, nonce, verifier, next: safeNext(req.query.next) };
      res.redirect(client.authorizationUrl({
        scope: config.oidc.scopes, state, nonce,
        code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256',
      }));
    } catch (e) { next(e); }
  });

  app.get('/auth/callback', async (req, res, next) => {
    try {
      const saved = req.session.oidc;
      // No saved sign-in attempt (cookies blocked, an old link, or a sign-in that took too long):
      // show a message instead of starting over, which could loop.
      if (!saved) return res.status(400).type('html').send(renderSignInProblem(res.locals.nonce));
      delete req.session.oidc;
      const client = await getClient();
      const params = client.callbackParams(req);
      const tokens = await client.callback(config.baseUrl + '/auth/callback', params,
        { state: saved.state, nonce: saved.nonce, code_verifier: saved.verifier });
      let claims = tokens.claims();
      if (!claims[config.oidc.personIdClaim] || !claims[config.oidc.emailClaim]) {
        try { claims = { ...claims, ...(await client.userinfo(tokens)) }; } catch {}
      }
      const veracrossId = claims[config.oidc.personIdClaim];
      const email = config.oidc.matchByEmail && claims.email_verified !== false ? claims[config.oidc.emailClaim] : null;
      const pid = await findPerson({ veracrossId, email });
      await audit(pid || null, pid ? 'sign_in' : 'sign_in_unmatched', { veracrossId: String(veracrossId || ''), email: email || '' }, req);
      if (!pid) return res.redirect('/no-access');
      await startSession(req, pid);
      res.redirect(saved.next || '/');
    } catch (e) { next(e); }
  });

  app.get('/auth/logout', (req, res) => {
    const u = currentUser(req);
    if (u) audit(u.pid, 'sign_out', {}, req).catch(() => {});
    req.session.destroy(() => {
      res.clearCookie('wams.sid');
      res.redirect(config.isTest ? '/test/signin' : (config.oidc.postLogoutUrl || '/signed-out'));
    });
  });
}

export async function startSession(req, pid) {
  await new Promise((ok, bad) => req.session.regenerate(e => (e ? bad(e) : ok())));   // new session id at sign-in
  req.session.user = { pid, signedInAt: Date.now() };
  req.session.csrf = crypto.randomBytes(24).toString('hex');
  await new Promise((ok, bad) => req.session.save(e => (e ? bad(e) : ok())));
  const id = await loadIdentity(pid);
  if (id) await markSeen(id);
}

async function markSeen(id) {
  const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const keys = [];
  if (id.studentSid) keys.push('stu:' + id.studentSid);
  for (const sid of id.guardianOf) keys.push('fam:' + sid);
  if (id.staffKey && (id.teaches || id.headDepts.length)) keys.push('tea:' + id.staffKey);
  await asSystem(async q => {
    for (const k of keys) {
      await q(`INSERT INTO records (kind, rkey, data, updated_by) VALUES ('seen',$1,$2,$3) ON CONFLICT (kind, rkey) DO NOTHING`, [k, JSON.stringify(day), id.pid]);
    }
  });
}

export async function audit(pid, action, detail, req, extra = {}) {
  await asSystem(q => q(`INSERT INTO audit_log (actor_pid, actor_name, as_pid, action, sid, detail, ip)
                         VALUES ($1, (SELECT first_name || ' ' || last_name FROM people WHERE pid = $1), $2, $3, $4, $5, $6)`,
    [pid, extra.asPid || null, action, extra.sid || null, JSON.stringify(detail || {}), req?.ip || null]));
}

// Every state-changing request must carry the session's CSRF token and come from our own origin.
export function csrfCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const token = req.get('x-wams-csrf');
  if (!token || !req.session?.csrf || token.length !== req.session.csrf.length ||
      !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf))) {
    return res.status(403).json({ error: 'This page is out of date. Please reload and try again.' });
  }
  const origin = req.get('origin');
  if (origin && config.baseUrl && origin !== new URL(config.baseUrl).origin) return res.status(403).json({ error: 'Request from another site was blocked.' });
  next();
}
