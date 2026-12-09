// Branch the large parent from an older timestamp whose state we know:
// node scripts/11-past-time-older.mjs <iso timestamp> <expected max id> [runs=5]
// Uses a point from 10-past-time (its pointInTime and parentMaxIdAtT), checked again later,
// so the point is further back in the history window.
import { api, waitOps, loadState, connString, firstQuery, now, sleep, writeResult, stats } from './lib.mjs';

const [at, expectMax, runsArg] = process.argv.slice(2);
if (!at || !expectMax) throw new Error('usage: 11-past-time-older.mjs <iso> <expected max id> [runs]');
const runs = Number(runsArg || 5);
const s = loadState();
const parent = s.parents.large;

const samples = [];
for (let i = 1; i <= runs; i++) {
  const t0 = now();
  const res = await api('POST', `/projects/${s.projectId}/branches`, {
    branch: { name: `pit-old-${Date.now()}`, parent_id: parent.branchId, parent_timestamp: at },
    endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
  });
  const apiMs = now() - t0;
  const [opsMs, q] = await Promise.all([
    waitOps(s.projectId, res.operations).then(() => now() - t0),
    firstQuery(connString(s, res.endpoints[0].host),
      `select max(id)::bigint as max_id, (select count(*)::int from items where id > ${Number(expectMax)}) as later from items`),
  ]);
  const sample = {
    run: i,
    ageSeconds: Math.round((Date.now() - Date.parse(at)) / 1000),
    apiMs: Math.round(apiMs),
    opsDoneMs: Math.round(opsMs),
    firstQueryMs: Math.round(apiMs + q.ms),
    branchMaxId: Number(q.rows[0].max_id),
    laterRows: q.rows[0].later,
    asOfT: String(q.rows[0].max_id) === String(expectMax) && q.rows[0].later === 0,
  };
  samples.push(sample);
  console.log(JSON.stringify(sample));
  const del = await api('DELETE', `/projects/${s.projectId}/branches/${res.branch.id}`);
  await waitOps(s.projectId, del.operations);
  await sleep(5000);
}
const file = writeResult('branch-past-time-older', {
  measuredAt: new Date().toISOString(),
  pointInTime: at,
  expectedMaxId: Number(expectMax),
  summary: { firstQueryMs: stats(samples.map((x) => x.firstQueryMs)), allAsOfT: samples.every((x) => x.asOfT) },
  samples,
});
console.log(`wrote ${file}`);
