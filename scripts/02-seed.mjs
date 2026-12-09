// Seed a parent branch: node scripts/02-seed.mjs <small|large> <millions of rows>
// Each row is about 330 bytes, so 1 million rows is about 0.33 GB on disk.
import { loadState, connString, query, now } from './lib.mjs';

const [size, millions] = [process.argv[2], Number(process.argv[3])];
const s = loadState();
const p = { ...s, ...s.parents[size] };
if (!s.parents?.[size] || !millions) throw new Error('usage: 02-seed.mjs <small|large> <millions>');
const url = connString(p, p.host);

await query(url, `create table if not exists items (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  payload text not null)`);

const batch = Math.min(1_000_000, Math.round(millions * 1_000_000));
const batches = Math.round((millions * 1_000_000) / batch);
for (let i = 0; i < batches; i++) {
  const t0 = now();
  await query(url, `insert into items (payload)
    select repeat(md5(g::text || $1), 8) from generate_series(1, $2) g`, [String(i), batch]);
  console.log(`batch ${i + 1}/${batches}: ${((now() - t0) / 1000).toFixed(1)} s`);
}
await query(url, 'vacuum analyze items');
const [r] = await query(url, `select count(*)::bigint as rows,
  pg_size_pretty(pg_database_size(current_database())) as size,
  pg_database_size(current_database()) as bytes from items`);
console.log(`${size}: ${r.rows} rows, ${r.size} (${r.bytes} bytes)`);
