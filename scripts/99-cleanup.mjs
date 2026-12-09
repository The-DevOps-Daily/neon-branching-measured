// Delete the benchmark project and forget the local state.
import fs from 'node:fs';
import { api, loadState } from './lib.mjs';

const s = loadState();
if (!s.projectId) process.exit(0);
const { project } = await api('GET', `/projects/${s.projectId}`);
if (!project.name.startsWith('branch-bench-')) throw new Error(`refusing to delete ${project.name}`);
await api('DELETE', `/projects/${s.projectId}`);
fs.rmSync(new URL('../.state.json', import.meta.url));
console.log(`deleted ${project.name} (${s.projectId})`);
