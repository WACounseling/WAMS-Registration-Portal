// Configuration from environment variables. See .env.example for every setting.
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// Load .env if present (simple KEY=VALUE lines; real environment variables win).
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const mode = (env.WAMS_MODE || 'production').toLowerCase();
const isTest = mode === 'test';
const isProd = !isTest;

function req(name) {
  const v = env[name];
  if (!v) throw new Error(`Missing required setting ${name}. See .env.example.`);
  return v;
}

export const config = {
  root: ROOT,
  mode,
  isTest,
  isProd,
  port: +(env.PORT || 3000),
  baseUrl: (env.BASE_URL || (isTest ? `http://localhost:${env.PORT || 3000}` : '')).replace(/\/$/, ''),
  trustProxy: env.TRUST_PROXY || (isProd ? '1' : '0'),
  sessionSecret: env.SESSION_SECRET || (isTest ? 'test-mode-only-secret-not-for-production-use' : ''),
  sessionIdleMinutes: +(env.SESSION_IDLE_MINUTES || 60),
  sessionMaxHours: +(env.SESSION_MAX_HOURS || 10),
  schoolYear: env.SCHOOL_YEAR || '2026-2027',
  timeZone: env.SCHOOL_TIMEZONE || 'America/New_York',
  schoolName: env.SCHOOL_NAME || 'Woodward Academy Middle School',
  helpEmail: env.HELP_EMAIL || 'helpdesk@woodward.edu',
  helpPhone: env.HELP_PHONE || '',
  db: {
    url: env.DATABASE_URL || '',                 // login role used by the web server
    ownerUrl: env.DATABASE_OWNER_URL || '',      // owner role used only by `npm run migrate`
    ssl: env.DATABASE_SSL || 'off',              // 'off' (Cloud SQL Auth Proxy) or 'require'
    sslCa: env.DATABASE_SSL_CA || '',
    testDir: env.WAMS_TEST_DB_DIR || '',         // test mode: folder for the embedded database ('' = in memory)
  },
  oidc: {
    issuer: env.VERACROSS_OIDC_ISSUER || '',
    clientId: env.VERACROSS_OIDC_CLIENT_ID || '',
    clientSecret: env.VERACROSS_OIDC_CLIENT_SECRET || '',
    scopes: env.VERACROSS_OIDC_SCOPES || 'openid profile email',
    personIdClaim: env.VERACROSS_PERSON_ID_CLAIM || 'sub',
    emailClaim: env.VERACROSS_EMAIL_CLAIM || 'email',
    matchByEmail: (env.VERACROSS_MATCH_BY_EMAIL || 'true') === 'true',
    postLogoutUrl: env.VERACROSS_POST_LOGOUT_URL || '',
  },
  veracrossApi: {
    base: (env.VERACROSS_API_BASE || '').replace(/\/$/, ''),          // e.g. https://api.veracross.com/<school>/v3
    tokenUrl: env.VERACROSS_API_TOKEN_URL || '',                       // e.g. https://accounts.veracross.com/<school>/oauth/token
    clientId: env.VERACROSS_API_CLIENT_ID || '',
    clientSecret: env.VERACROSS_API_CLIENT_SECRET || '',
    scopes: env.VERACROSS_API_SCOPES || '',
    pageSize: +(env.VERACROSS_API_PAGE_SIZE || 1000),
    exportMode: env.VERACROSS_EXPORT_MODE || 'file',                   // 'file' (Course Request import) or 'api'
    exportDir: env.VERACROSS_EXPORT_DIR || path.join(ROOT, 'exports'),
    syncHour: +(env.VERACROSS_SYNC_HOUR ?? 2),                         // nightly sync hour (server local time); -1 = off
  },
  mail: {
    enabled: (env.EMAIL_ENABLED || 'false') === 'true',
    host: env.SMTP_HOST || 'smtp-relay.gmail.com',
    port: +(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || 'WAMS Course Registration <registration@woodward.edu>',
    allowedDomains: (env.MAIL_ALLOWED_RECIPIENT_DOMAINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  },
};

// Refuse unsafe combinations before anything starts.
export function checkConfig() {
  const problems = [];
  if (isTest && env.NODE_ENV === 'production') problems.push('WAMS_MODE=test cannot run with NODE_ENV=production.');
  if (isTest && env.DATABASE_URL) problems.push('Test mode uses its own embedded database. Unset DATABASE_URL to run test mode.');
  if (!['production', 'test'].includes(mode)) problems.push(`WAMS_MODE must be "production" or "test" (got "${mode}").`);
  if (isProd) {
    for (const k of ['DATABASE_URL', 'SESSION_SECRET', 'BASE_URL', 'VERACROSS_OIDC_ISSUER', 'VERACROSS_OIDC_CLIENT_ID', 'VERACROSS_OIDC_CLIENT_SECRET']) {
      if (!env[k]) problems.push(`Missing required setting ${k}.`);
    }
    if (config.sessionSecret && config.sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters.');
    if (config.baseUrl && !config.baseUrl.startsWith('https://')) problems.push('BASE_URL must start with https:// in production.');
  }
  if (problems.length) {
    const err = new Error('Configuration problems:\n  - ' + problems.join('\n  - '));
    err.problems = problems;
    throw err;
  }
}

export { req };
