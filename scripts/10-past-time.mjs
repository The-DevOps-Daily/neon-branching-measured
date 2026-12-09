// Branch from a past point in time: node scripts/10-past-time.mjs [runs=7]
// Each run: read the parent's clock (T), wait, insert 1,000 marked rows on the parent, then
// create a branch with parent_timestamp = T + 1 s, which is before the insert committed.
// Clock: from the create request to the first query on the branch. Pass if the branch has the
// parent's rows up to T (same max id as before the insert) and none of the marked rows.
import { api, waitOps, loadState, connString, firstQuery, query, now, sleep, writeResult, stats } from './lib.mjs';

const runs = Number(process.argv[2] || 7);
const s = loadState();
const parent = s.parents.large;
const pUrl = connString(s, parent.host);

const samples = [];
for (let i = 1; i <= runs; i++) {
  const tag = `pit-${Date.now()}`;
  const [{ t, max_id: maxBefore }] = await query(pUrl, `select now() as t, max(id)::bigint as max_id from items`);
  await sleep(3000);
  await query(pUrl, `insert into items (payload) select $1 from generate_series(1, 1000)`, [tag]);
  const [{ n, committed }] = await query(pUrl, `select count(*)::int as n, now() as committed from items where id > $2 and payload = $1`, [tag, maxBefore]);
  const pointInTime = new Date(new Date(t).getTime() + 1000).toISOString();
  await sleep(2000);

  const t0 = now();
  const res = await api('POST', `/projects/${s.projectId}/branches`, {
    branch: { name: `pit-${Date.now()}`, parent_id: parent.branchId, parent_timestamp: pointInTime },
    endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
  });
  const apiMs = now() - t0;
  const url = connString(s, res.endpoints[0].host);
  const [opsMs, q] = await Promise.all([
    waitOps(s.projectId, res.operations).then(() => now() - t0),
    firstQuery(url, `select max(id)::bigint as max_id, (select count(*)::int from items where id > ${maxBefore}) as marked from items`),
  ]);
  const sample = {
    run: i,
    pointInTime,
    insertCommittedAt: new Date(committed).toISOString(),
    parentMarkedRows: n,
    apiMs: Math.round(apiMs),
    opsDoneMs: Math.round(opsMs),
    firstQueryMs: Math.round(apiMs + q.ms),
    connectAttempts: q.attempts,
    branchMaxId: Number(q.rows[0].max_id),
    parentMaxIdAtT: Number(maxBefore),
    branchMarkedRows: q.rows[0].marked,
    asOfT: String(q.rows[0].max_id) === String(maxBefore) && q.rows[0].marked === 0,
  };
  samples.push(sample);
  console.log(JSON.stringify(sample));
  const del = await api('DELETE', `/projects/${s.projectId}/branches/${res.branch.id}`);
  await waitOps(s.projectId, del.operations);
  await sleep(5000);
}

const file = writeResult('branch-past-time', {
  measuredAt: new Date().toISOString(),
  region: s.region,
  pgVersion: s.pgVersion,
  parentDbBytes: Number((await query(pUrl, 'select pg_database_size(current_database())::bigint as b'))[0].b),
  summary: {
    apiMs: stats(samples.map((x) => x.apiMs)),
    opsDoneMs: stats(samples.map((x) => x.opsDoneMs)),
    firstQueryMs: stats(samples.map((x) => x.firstQueryMs)),
    allAsOfT: samples.every((x) => x.asOfT),
  },
  samples,
});
console.log(`wrote ${file}`);
