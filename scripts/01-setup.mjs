// Create one project with two parent branches of different size:
// "small" is the main branch, "large" is a branch of main that we seed with a few GB.
import { api, waitOps, loadState, saveState, ORG_ID, REGION } from './lib.mjs';

const state = loadState();
const tag = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const endpoint = { autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 4, suspend_timeout_seconds: 300 };

if (!state.projectId) {
  const res = await api('POST', '/projects', {
    project: { name: `branch-bench-${tag}`, region_id: REGION, org_id: ORG_ID, default_endpoint_settings: endpoint },
  });
  await waitOps(res.project.id, res.operations);
  const role = res.roles.find((r) => !r.protected) || res.roles[0];
  Object.assign(state, {
    projectId: res.project.id,
    pgVersion: res.project.pg_version,
    region: REGION,
    role: role.name,
    password: role.password,
    database: res.databases[0].name,
    parents: { small: { branchId: res.branch.id, host: res.endpoints[0].host } },
  });
  saveState(state);
  console.log(`created ${res.project.id} (Postgres ${res.project.pg_version}, ${REGION})`);
}

if (!state.parents.large) {
  const res = await api('POST', `/projects/${state.projectId}/branches`, {
    branch: { name: 'large-parent' },
    endpoints: [{ type: 'read_write', ...endpoint }],
  });
  await waitOps(state.projectId, res.operations);
  state.parents.large = { branchId: res.branch.id, host: res.endpoints[0].host };
  saveState(state);
  console.log(`large parent branch ${res.branch.id}`);
}
