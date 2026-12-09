// Shared helpers: Neon API calls, operation polling, timed Postgres queries.
import fs from 'node:fs';
import pg from 'pg';

export const API = 'https://console.neon.tech/api/v2';
const KEY = process.env.NEON_API_KEY;
if (!KEY) throw new Error('Set NEON_API_KEY in the environment');

export const ORG_ID = process.env.NEON_ORG_ID;
export const REGION = process.env.NEON_REGION || 'aws-eu-central-1';
const STATE = new URL('../.state.json', import.meta.url);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => performance.now();

export async function api(method, path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: {
        Authorization: `Bearer ${KEY}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    // 423 = another operation is still running on the project; wait and retry.
    if ((res.status === 423 || res.status === 429) && attempt < 60) {
      await sleep(1000);
      continue;
    }
    if (!res.ok) {
      const err = new Error(`${method} ${path} -> ${res.status}: ${text}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }
}

// Poll until every operation returned by a call has finished.
export async function waitOps(projectId, operations = []) {
  for (const op of operations) {
    for (;;) {
      const { operation } = await api('GET', `/projects/${projectId}/operations/${op.id}`);
      if (operation.status === 'finished') break;
      if (['failed', 'error', 'cancelled'].includes(operation.status)) {
        throw new Error(`operation ${op.action} ${operation.status}: ${operation.error || ''}`);
      }
      await sleep(200);
    }
  }
}

export function loadState() {
  return fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
}
export function saveState(s) {
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });
}

export function connString(p, host) {
  return `postgresql://${p.role}:${encodeURIComponent(p.password)}@${host}/${p.database}?sslmode=verify-full`;
}

// Open a fresh connection and run one query; retry until it works or times out.
export async function firstQuery(url, sql, { timeoutMs = 120000 } = {}) {
  const t0 = now();
  let attempts = 0;
  for (;;) {
    attempts++;
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000 });
    client.on('error', () => {});
    try {
      await client.connect();
      const res = await client.query(sql);
      await client.end();
      return { ms: now() - t0, attempts, rows: res.rows };
    } catch (e) {
      await client.end().catch(() => {});
      if (now() - t0 > timeoutMs) throw e;
      await sleep(250);
    }
  }
}

export async function query(url, sql, params) {
  const client = new pg.Client({ connectionString: url });
  client.on('error', () => {});
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end();
  }
}

export function writeResult(name, data) {
  const dir = new URL('../results/', import.meta.url);
  fs.mkdirSync(dir, { recursive: true });
  const file = new URL(`${name}.json`, dir);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return file.pathname;
}

export function stats(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
  const median = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { n: s.length, min: s[0], median, p90: q(0.9), max: s[s.length - 1] };
}
