// What an idle branch compute does: node scripts/06-idle.mjs [suspendSeconds=60] [watchMinutes=5]
// Create a branch whose compute suspends after N seconds, run one query, then watch the
// compute state and the branch's compute counters while nobody connects.
import { api, waitOps, loadState, connString, firstQuery, sleep, writeResult } from './lib.mjs';

const suspend = Number(process.argv[2] || 60);
const watchMin = Number(process.argv[3] || 5);
const s = loadState();
const p = { ...s };

const res = await api('POST', `/projects/${s.projectId}/branches`, {
  branch: { name: `idle-${Date.now()}`, parent_id: s.parents.large.branchId },
  endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1,
    suspend_timeout_seconds: suspend }],
});
await waitOps(s.projectId, res.operations);
const ep = res.endpoints[0];
await firstQuery(connString(p, ep.host), 'select max(id) from items');
const tLast = Date.now();

const timeline = [];
const end = tLast + watchMin * 60_000;
let idleAfter = null;
while (Date.now() < end) {
  const { endpoint } = await api('GET', `/projects/${s.projectId}/endpoints/${ep.id}`);
  const { branch } = await api('GET', `/projects/${s.projectId}/branches/${res.branch.id}`);
  const row = {
    secondsSinceLastQuery: Math.round((Date.now() - tLast) / 1000),
    state: endpoint.current_state,
    computeTimeSeconds: branch.compute_time_seconds,
    activeTimeSeconds: branch.active_time_seconds,
  };
  if (!idleAfter && endpoint.current_state === 'idle') idleAfter = row.secondsSinceLastQuery;
  timeline.push(row);
  console.log(JSON.stringify(row));
  await sleep(15000);
}
const del = await api('DELETE', `/projects/${s.projectId}/branches/${res.branch.id}`);
await waitOps(s.projectId, del.operations);
const file = writeResult('idle', { measuredAt: new Date().toISOString(), suspendTimeoutSeconds: suspend,
  idleAfterSeconds: idleAfter, pollEverySeconds: 15, timeline });
console.log(`wrote ${file}`);
