// Cold start of a branch compute: node scripts/04-cold-start.mjs <small|large> [runs=10]
// Create one branch, then repeatedly suspend its compute through the API and time
// a fresh connection plus one query (the wake-up a client sees after scale to zero).
import { api, waitOps, loadState, connString, firstQuery, query, sleep, writeResult, stats } from './lib.mjs';

const size = process.argv[2];
const runs = Number(process.argv[3] || 10);
const s = loadState();
const parent = s.parents[size];
const p = { ...s };

const res = await api('POST', `/projects/${s.projectId}/branches`, {
  branch: { name: `cold-${size}-${Date.now()}`, parent_id: parent.branchId },
  endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
});
await waitOps(s.projectId, res.operations);
const ep = res.endpoints[0];
const url = connString(p, ep.host);
await firstQuery(url, 'select 1');

const samples = [];
for (let i = 1; i <= runs; i++) {
  const sus = await api('POST', `/projects/${s.projectId}/endpoints/${ep.id}/suspend`);
  await waitOps(s.projectId, sus.operations);
  for (;;) {
    const { endpoint } = await api('GET', `/projects/${s.projectId}/endpoints/${ep.id}`);
    if (endpoint.current_state === 'idle') break;
    await sleep(500);
  }
  await sleep(3000);
  const q = await firstQuery(url, 'select max(id)::bigint as max_id from items');
  // A warm query on a new connection, for comparison.
  const warm = await firstQuery(url, 'select max(id)::bigint as max_id from items');
  const sample = { run: i, coldMs: Math.round(q.ms), warmMs: Math.round(warm.ms), attempts: q.attempts };
  samples.push(sample);
  console.log(JSON.stringify(sample));
}

const del = await api('DELETE', `/projects/${s.projectId}/branches/${res.branch.id}`);
await waitOps(s.projectId, del.operations);
const file = writeResult(`cold-start-${size}`, {
  measuredAt: new Date().toISOString(),
  region: s.region,
  summary: { coldMs: stats(samples.map((x) => x.coldMs)), warmMs: stats(samples.map((x) => x.warmMs)) },
  samples,
});
console.log(`wrote ${file}`);
