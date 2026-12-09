// Print a summary of every results/*.json file.
import fs from 'node:fs';

const dir = new URL('../results/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
const s = (ms) => (ms / 1000).toFixed(2) + ' s';

for (const size of ['small', 'large']) {
  const f = `branch-${size}.json`;
  if (!fs.existsSync(new URL(f, dir))) continue;
  const r = read(f);
  const { apiMs, opsDoneMs, firstQueryMs, allSameData } = r.summary;
  console.log(`branch of ${(r.parent.dbBytes / 1e9).toFixed(2)} GB parent (${firstQueryMs.n} runs): ` +
    `API ${s(apiMs.median)}, ready ${s(opsDoneMs.median)}, first query median ${s(firstQueryMs.median)} ` +
    `(min ${s(firstQueryMs.min)}, max ${s(firstQueryMs.max)}), parent's rows on every branch: ${allSameData}`);
}
for (const size of ['small', 'large']) {
  const f = `cold-start-${size}.json`;
  if (!fs.existsSync(new URL(f, dir))) continue;
  const r = read(f);
  console.log(`cold start (${size} parent, ${r.summary.coldMs.n} runs): median ${r.summary.coldMs.median} ms ` +
    `(max ${r.summary.coldMs.max} ms); warm reconnect median ${r.summary.warmMs.median} ms`);
}
if (fs.existsSync(new URL('expiry.json', dir))) {
  for (const b of read('expiry.json').branches) {
    console.log(`expiry (${b.how}): deleted ${b.lagSeconds} s after expires_at, compute removed: ${b.endpointGone}`);
  }
}
if (fs.existsSync(new URL('idle.json', dir))) {
  const r = read('idle.json');
  const first = r.timeline.find((x) => x.state === 'idle');
  const last = r.timeline.at(-1);
  console.log(`idle: suspend_timeout ${r.suspendTimeoutSeconds} s, compute idle after ~${r.idleAfterSeconds} s; ` +
    `compute_time_seconds ${first?.computeTimeSeconds} at suspend, ${last.computeTimeSeconds} after ${last.secondsSinceLastQuery} s`);
}
