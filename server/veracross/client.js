// Minimal Veracross Data API client: OAuth 2 client credentials, paging, JSON.
// Paths, query parameters and field names come from db/veracross-mapping.json.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export const MAPPING = JSON.parse(fs.readFileSync(path.join(config.root, 'db', 'veracross-mapping.json'), 'utf8'));

let token = null;

async function getToken() {
  if (token && token.exp > Date.now() + 30e3) return token.value;
  const v = config.veracrossApi;
  if (!v.tokenUrl || !v.clientId || !v.clientSecret) throw new Error('Veracross API is not configured (VERACROSS_API_TOKEN_URL, VERACROSS_API_CLIENT_ID, VERACROSS_API_CLIENT_SECRET).');
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: v.clientId, client_secret: v.clientSecret, ...(v.scopes ? { scope: v.scopes } : {}) });
  const r = await fetch(v.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!r.ok) throw new Error(`Veracross token request failed (${r.status})`);
  const j = await r.json();
  token = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.value;
}

const fill = s => String(s).replace('{SCHOOL_YEAR_START}', config.schoolYear.slice(0, 4));

export async function getAll(apiPath, query = {}) {
  const v = config.veracrossApi;
  if (!v.base) throw new Error('VERACROSS_API_BASE is not set.');
  const out = [];
  for (let page = 1; page < 500; page++) {
    const u = new URL(v.base + apiPath);
    for (const [k, val] of Object.entries(query)) u.searchParams.set(k, fill(val));
    const r = await fetch(u, {
      headers: { Authorization: 'Bearer ' + await getToken(), Accept: 'application/json', 'X-Page-Size': String(v.pageSize), 'X-Page-Number': String(page) },
    });
    if (r.status === 429) { await new Promise(ok => setTimeout(ok, 2000)); page--; continue; }
    if (!r.ok) throw new Error(`Veracross ${apiPath} returned ${r.status}`);
    const j = await r.json();
    const rows = Array.isArray(j) ? j : (j.data || j.results || []);
    out.push(...rows);
    if (rows.length < v.pageSize) break;
  }
  return out;
}

export async function post(apiPath, body) {
  const r = await fetch(config.veracrossApi.base + apiPath, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await getToken(), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`Veracross returned ${r.status}: ${text.slice(0, 300)}`), { status: r.status, body: text });
  try { return JSON.parse(text); } catch { return {}; }
}

// Read a (possibly dotted) field from an API record.
export const pick = (obj, f) => (f ? String(f).split('.').reduce((o, k) => (o == null ? o : o[k]), obj) : undefined);
