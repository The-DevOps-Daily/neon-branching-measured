// Branch expiration: node scripts/05-expiry.mjs [minutes=3]
// Branch A gets expires_at when it is created. Branch B is created without one and
// gets expires_at later through PATCH. Then poll both until Neon deletes them.
import { api, waitOps, loadState, sleep, writeResult } from './lib.mjs';

const minutes = Number(process.argv[2] || 3);
const s = loadState();
const parent = s.parents.large;
const at = () => new Date(Date.now() + minutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');

const a = await api('POST', `/projects/${s.projectId}/branches`, {
  branch: { name: `ttl-on-create-${Date.now()}`, parent_id: parent.branchId, expires_at: at() },
  endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
});
await waitOps(s.projectId, a.operations);

const b = await api('POST', `/projects/${s.projectId}/branches`, {
  branch: { name: `ttl-by-patch-${Date.now()}`, parent_id: parent.branchId },
  endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1 }],
});
await waitOps(s.projectId, b.operations);
const patched = await api('PATCH', `/projects/${s.projectId}/branches/${b.branch.id}`, {
  branch: { expires_at: at() },
});

const tracked = [
  { how: 'expires_at on create', id: a.branch.id, endpointId: a.endpoints[0].id,
    expiresAt: a.branch.expires_at, ttlSeconds: a.branch.ttl_interval_seconds },
  { how: 'expires_at by PATCH', id: b.branch.id, endpointId: b.endpoints[0].id,
    expiresAt: patched.branch.expires_at, ttlSeconds: patched.branch.ttl_interval_seconds },
];
console.log(JSON.stringify(tracked, null, 2));

const deadline = Date.now() + (minutes + 30) * 60_000; // bounded wait
while (tracked.some((t) => !t.goneAt) && Date.now() < deadline) {
  for (const t of tracked.filter((x) => !x.goneAt)) {
    try {
      await api('GET', `/projects/${s.projectId}/branches/${t.id}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      t.goneAt = new Date().toISOString();
      t.lagSeconds = Math.round((Date.parse(t.goneAt) - Date.parse(t.expiresAt)) / 1000);
      const { endpoints } = await api('GET', `/projects/${s.projectId}/endpoints`);
      t.endpointGone = !endpoints.some((ep) => ep.id === t.endpointId);
      console.log(`${t.how}: gone at ${t.goneAt}, ${t.lagSeconds} s after expires_at, endpoint gone: ${t.endpointGone}`);
    }
  }
  await sleep(5000);
}
const file = writeResult('expiry', { measuredAt: new Date().toISOString(), minutes, pollEverySeconds: 5, branches: tracked });
console.log(`wrote ${file}`);
