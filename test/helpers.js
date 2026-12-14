// Test helpers: start the portal in test mode and act as a signed-in person.
process.env.WAMS_MODE = 'test';
delete process.env.DATABASE_URL;

let server, base;

export async function startServer() {
  if (server) return base;
  const { createApp } = await import('../server/index.js');
  const app = await createApp();
  await new Promise(ok => { server = app.listen(0, ok); });
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}
export async function stopServer() {
  if (server) await new Promise(ok => server.close(ok));
  const { closeDb } = await import('../server/db.js');
  await closeDb();
}

// A browser-like client with its own cookie.
export class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(path, opts = {}) {
    const r = await fetch(base + path, { redirect: 'manual', ...opts, headers: { ...(opts.headers || {}), cookie: this.cookie } });
    const sc = r.headers.getSetCookie?.() || [];
    for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('wams.sid=')) this.cookie = kv; }
    return r;
  }
  async signIn(pid) {
    const page = await (await this.req('/test/signin')).text();
    const t = page.match(/name="t" value="([a-f0-9]+)"/)[1];
    const r = await this.req('/test/signin', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ t, pid, next: '/' }) });
    if (r.status !== 302) throw new Error('sign in failed ' + r.status);
    const boot = await this.boot();
    this.csrf = boot.csrf;
    return boot;
  }
  async boot() {
    const r = await this.req('/api/boot');
    if (r.status !== 200) throw new Error('boot ' + r.status);
    return r.json();
  }
  async post(path, body, { csrf = true } = {}) {
    const r = await this.req('/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(csrf ? { 'x-wams-csrf': this.csrf } : {}) }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch {}
    return { status: r.status, body: j };
  }
  save(changes = [], adds = []) { return this.post('/save', { changes, adds }); }
}
