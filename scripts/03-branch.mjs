// Time branch creation from a parent: node scripts/03-branch.mjs <small|large> [runs=10]
// For each run: POST the branch with its own compute, then in parallel
//   - poll the create operations until they finish (API "ready")
//   - open a connection to the new branch and run a query (first query)
// and check the branch sees the parent's rows. Then delete the branch.
import { api, waitOps, loadState, connString, firstQuery, query, now, sleep, writeResult, stats } from './lib.mjs';

const size = process.argv[2];
const runs = Number(process.argv[3] || 10);
const s = loadState();
const parent = s.parents[size];
if (!parent) throw new Error('usage: 03-branch.mjs <small|large> [runs]');
const p = { ...s };

const [ref] = await query(connString(p, parent.host),
  `select max(id)::bigint as max_id, pg_database_size(current_database())::bigint as bytes from items`);
console.log(`${size} parent: max(id)=${ref.max_id}, ${(ref.bytes / 1e9).toFixed(2)} GB`);

const samples = [];
for (let i = 1; i <= runs; i++) {
  const t0 = now();
  const res = await api('POST', `/projects/${s.projectId}/branches`, {
    branch: { name: `bench-${size}-${Date.now()}`, parent_id: parent.branchId },
    endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
  });
  const apiMs = now() - t0;
  const url = connString(p, res.endpoints[0].host);
  const [opsMs, q] = await Promise.all([
    waitOps(s.projectId, res.operations).then(() => now() - t0),
    firstQuery(url, 'select max(id)::bigint as max_id from items'),
  ]);
  const queryMs = apiMs + q.ms;
  const [{ bytes }] = await query(url, 'select pg_database_size(current_database())::bigint as bytes');
  const sample = {
    run: i,
    apiMs: Math.round(apiMs),
    opsDoneMs: Math.round(opsMs),
    firstQueryMs: Math.round(queryMs),
    connectAttempts: q.attempts,
    sameData: String(q.rows[0].max_id) === String(ref.max_id),
    branchDbBytes: Number(bytes),
  };
  samples.push(sample);
  console.log(JSON.stringify(sample));
  const del = await api('DELETE', `/projects/${s.projectId}/branches/${res.branch.id}`);
  await waitOps(s.projectId, del.operations);
  await sleep(5000);
}

const file = writeResult(`branch-${size}`, {
  measuredAt: new Date().toISOString(),
  region: s.region,
  pgVersion: s.pgVersion,
  parent: { size, maxId: Number(ref.max_id), dbBytes: Number(ref.bytes) },
  summary: {
    apiMs: stats(samples.map((x) => x.apiMs)),
    opsDoneMs: stats(samples.map((x) => x.opsDoneMs)),
    firstQueryMs: stats(samples.map((x) => x.firstQueryMs)),
    allSameData: samples.every((x) => x.sameData),
  },
  samples,
});
console.log(`wrote ${file}`);
