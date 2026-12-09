// Reset a child branch to its parent's latest state: node scripts/09-reset.mjs [runs=7]
// One child of the large parent. Each run: write rows on the child (local changes) and on the
// parent (new data), then POST /branches/{child}/restore with source_branch_id = parent
// (the API behind `neon branches reset --parent`). Clock: from the request until a new
// connection to the child sees the parent's new rows. Also checks the child's own rows are gone
// and that the child kept its compute host, so the connection string does not change.
import { api, waitOps, loadState, connString, query, now, sleep, writeResult, stats } from './lib.mjs';

const runs = Number(process.argv[2] || 7);
const s = loadState();
const parent = s.parents.large;
const pUrl = connString(s, parent.host);

const res = await api('POST', `/projects/${s.projectId}/branches`, {
  branch: { name: `reset-child-${Date.now()}`, parent_id: parent.branchId },
  endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
});
await waitOps(s.projectId, res.operations);
const child = { id: res.branch.id, host: res.endpoints[0].host };
const cUrl = connString(s, child.host);
console.log(`child ${child.id}`);

// Retry until a query returns what we expect (the compute restarts during a reset).
async function until(url, sql, ok, timeoutMs = 120000) {
  const t0 = now();
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      const rows = await query(url, sql);
      if (ok(rows)) return { ms: now() - t0, attempts, rows };
    } catch {}
    if (now() - t0 > timeoutMs) throw new Error(`timeout: ${sql}`);
    await sleep(250);
  }
}

const samples = [];
try {
  for (let i = 1; i <= runs; i++) {
    const tag = `reset-${Date.now()}`;
    // Both sides continue the same identity sequence, so new rows on either side have id > base.
    // Filtering on id uses the primary key; a full count over 15M rows would time the scan instead.
    const [{ max_id: base }] = await query(pUrl, 'select max(id)::bigint as max_id from items');
    await query(cUrl, `insert into items (payload) select 'child-' || $1 from generate_series(1, 100)`, [tag]);
    await query(pUrl, `insert into items (payload) select 'parent-' || $1 from generate_series(1, 1000)`, [tag]);
    const [p] = await query(pUrl, 'select max(id)::bigint as max_id from items');
    const [before] = await query(cUrl, `select count(*) filter (where payload = 'parent-' || $1)::int as parent_rows,
      count(*) filter (where payload = 'child-' || $1)::int as child_rows from items where id > $2`, [tag, base]);

    const t0 = now();
    const r = await api('POST', `/projects/${s.projectId}/branches/${child.id}/restore`, { source_branch_id: parent.branchId });
    const apiMs = now() - t0;
    const [opsMs, q] = await Promise.all([
      waitOps(s.projectId, r.operations).then(() => now() - t0),
      until(cUrl, `select m.max_id, x.parent_rows, x.child_rows from (select
          count(*) filter (where payload = 'parent-${tag}')::int as parent_rows,
          count(*) filter (where payload = 'child-${tag}')::int as child_rows from items where id > ${base}) x,
          (select max(id)::bigint as max_id from items) m`,
        (rows) => rows[0].parent_rows === 1000),
    ]);
    const after = q.rows[0];
    const { endpoints } = await api('GET', `/projects/${s.projectId}/branches/${child.id}/endpoints`);
    const sample = {
      run: i,
      before: { parentRowsOnChild: before.parent_rows, childOwnRows: before.child_rows },
      apiMs: Math.round(apiMs),
      opsDoneMs: Math.round(opsMs),
      seesParentMs: Math.round(apiMs + q.ms),
      connectAttempts: q.attempts,
      after: { parentRowsOnChild: after.parent_rows, childOwnRows: after.child_rows },
      sameMaxId: String(after.max_id) === String(p.max_id),
      sameHost: endpoints[0].host === child.host,
    };
    samples.push(sample);
    console.log(JSON.stringify(sample));
    await sleep(5000);
  }
} finally {
  const del = await api('DELETE', `/projects/${s.projectId}/branches/${child.id}`);
  await waitOps(s.projectId, del.operations);
  console.log(`deleted child ${child.id}`);
}

const file = writeResult('reset-from-parent', {
  measuredAt: new Date().toISOString(),
  region: s.region,
  pgVersion: s.pgVersion,
  parentDbBytes: Number((await query(pUrl, 'select pg_database_size(current_database())::bigint as b'))[0].b),
  summary: {
    apiMs: stats(samples.map((x) => x.apiMs)),
    opsDoneMs: stats(samples.map((x) => x.opsDoneMs)),
    seesParentMs: stats(samples.map((x) => x.seesParentMs)),
    allSeeParentRows: samples.every((x) => x.after.parentRowsOnChild === 1000 && x.sameMaxId),
    allLocalRowsGone: samples.every((x) => x.after.childOwnRows === 0),
    allSameHost: samples.every((x) => x.sameHost),
  },
  samples,
});
console.log(`wrote ${file}`);
