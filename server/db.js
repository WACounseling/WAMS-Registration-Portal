// Database access. Every query runs inside a transaction that sets the database
// role and the signed-in person, so PostgreSQL row-level security applies.
//
//   asUser(ctx, fn)  -> SET LOCAL ROLE wams_app;  wams.pid = ctx.pid; wams.readonly = ctx.readonly
//   asSystem(fn)     -> SET LOCAL ROLE wams_sync  (Veracross sync, jobs, server-side rules)
//
// fn receives q(sql, params) -> rows.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

let impl = null;

class PgImpl {
  constructor(url) {
    this.url = url;
  }
  async init() {
    const pg = (await import('pg')).default;
    const ssl = config.db.ssl === 'require'
      ? { rejectUnauthorized: true, ...(config.db.sslCa ? { ca: fs.readFileSync(config.db.sslCa, 'utf8') } : {}) }
      : false;
    this.pool = new pg.Pool({ connectionString: this.url, ssl, max: 10, idleTimeoutMillis: 30000 });
  }
  async tx(fn) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const q = async (sql, params = []) => (await c.query(sql, params)).rows;
      const out = await fn(q);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch {}
      throw e;
    } finally {
      c.release();
    }
  }
  async exec(sql) {
    const c = await this.pool.connect();
    try { await c.query(sql); } finally { c.release(); }
  }
  async close() { await this.pool?.end(); }
}

// Embedded PostgreSQL (PGlite) for test mode and automated tests only.
class PgliteImpl {
  constructor(dir) { this.dir = dir; this.chain = Promise.resolve(); }
  async init() {
    const { PGlite } = await import('@electric-sql/pglite');
    this.db = this.dir ? new PGlite(this.dir) : new PGlite();
    await this.db.waitReady;
  }
  tx(fn) {
    const run = async () => this.db.transaction(async t => {
      const q = async (sql, params = []) => (await t.query(sql, params)).rows;
      return fn(q);
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
  async exec(sql) {
    const p = this.chain.then(() => this.db.exec(sql));
    this.chain = p.catch(() => {});
    return p;
  }
  async close() { await this.db?.close(); }
}

export async function initDb({ test = config.isTest, dir = config.db.testDir, url = config.db.url } = {}) {
  impl = test ? new PgliteImpl(dir) : new PgImpl(url);
  await impl.init();
  return impl;
}

export async function migrate() {
  const sql = fs.readFileSync(path.join(config.root, 'db', 'schema.sql'), 'utf8');
  await impl.exec(sql);
}

function setCtx(q, ctx) {
  return q(`SELECT set_config('search_path', 'wams, public', true),
                   set_config('wams.pid', $1, true),
                   set_config('wams.readonly', $2, true)`, [ctx.pid || '', ctx.readonly ? '1' : '0']);
}

export async function asUser(ctx, fn) {
  if (!ctx || !ctx.pid) throw Object.assign(new Error('Not signed in'), { status: 401 });
  return impl.tx(async q => {
    await q('SET LOCAL ROLE wams_app');
    await setCtx(q, ctx);
    return fn(q);
  });
}

export async function asSystem(fn) {
  return impl.tx(async q => {
    await q('SET LOCAL ROLE wams_sync');
    await q(`SELECT set_config('search_path', 'wams, public', true), set_config('wams.pid', '', true)`);
    return fn(q);
  });
}

export async function closeDb() { await impl?.close(); impl = null; }
