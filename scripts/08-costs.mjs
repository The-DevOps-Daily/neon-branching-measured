// Monthly cost of N branches on each service, from list prices verified on 2026-12-09.
// Branch costs only, on top of what you already pay for production.
// Usage: node scripts/08-costs.mjs
const H = 730; // hours in a month

// Scenario A: N long-lived dev branches, alive all month, each used 40 h a month
// in about 20 sessions, with ~50 MB of changes. Scenario B: 100 preview branches a
// month, each alive 48 h (then deleted or expired), used 4 h in 4 sessions, spread out so
// that no more than 9 previews are alive at once (peak). Row and storage use stays within
// each plan's included quotas (Turso also meters rows read and written).
const scenarios = {
  'A: 20 long-lived': { branches: 20, aliveH: H, activeH: 40, sessions: 20, gb: 0.05 },
  'A: 100 long-lived': { branches: 100, aliveH: H, activeH: 40, sessions: 20, gb: 0.05 },
  'B: 100 previews of 48 h': { branches: 100, aliveH: 48, activeH: 4, sessions: 4, gb: 0.05, peak: 9 },
  'B worst case: all 100 at once': { branches: 100, aliveH: 48, activeH: 4, sessions: 4, gb: 0.05, peak: 100 },
};

const services = {
  // Launch: 10 branches per project included (root counts), extra $1.50 per branch-month
  // metered hourly, $0.106 per CU-hour, $0.35 per GB-month, scale to zero after 5 min.
  'Neon Launch, 0.25 CU': (s) => {
    // Extra branch-hours: branches alive beyond the 10 included (the root counts), each hour.
    const alive = s.peak ?? s.branches;
    const extraBranchMonths = (Math.max(0, alive + 1 - 10) * Math.min(s.aliveH, H)) / H;
    const cuHours = 0.25 * (s.activeH + s.sessions * (5 / 60));
    const storage = s.branches * s.gb * (s.aliveH / H) * 0.35;
    return extraBranchMonths * 1.5 + s.branches * cuHours * 0.106 + storage;
  },
  // No per-branch fee; micro $0.012/h while running; scale to zero after 30 min idle
  // (default); $0.28 per GB-month on the changed data.
  'Xata Cloud, micro': (s) =>
    s.branches * ((s.activeH + s.sessions * 0.5) * 0.012 + s.gb * (s.aliveH / H) * 0.28),
  // Micro compute $0.01344/h for every hour the branch runs; no scale to zero documented.
  'Supabase Pro, Micro': (s) => s.branches * s.aliveH * 0.01344,
  // Each development branch is $5 a month (prorated), billed as a new cluster, no idle suspend.
  'PlanetScale Postgres, PS-5 dev': (s) => s.branches * 5 * (s.aliveH / H),
  // PS-DEV ~$10 per 730 h, 2 x 730 h included per database, billed while running.
  'PlanetScale Vitess, PS-DEV': (s) => Math.max(0, s.branches * s.aliveH - 2 * H) * (10 / H),
};

const rows = [];
for (const [name, fn] of Object.entries(services)) {
  const row = { service: name };
  for (const [sc, s] of Object.entries(scenarios)) row[sc] = Math.round(fn(s) * 100) / 100;
  rows.push(row);
}
console.table(rows);

// Turso bills plans and storage, not compute. Each branch is a new database that counts
// against the database quota and "consumes your storage quota"; the docs do not say whether
// that is the changes only or a full copy, so we print both ends. Production: 1 GB.
// Free: 100 databases, 5 GB. Developer: $5.99/month, 9 GB, then $0.75/GB.
// Scaler: $29/month, 24 GB, then $0.50/GB.
function turso(dbs, gb) {
  const plans = [
    dbs <= 100 && gb <= 5 ? 0 : Infinity,
    5.99 + Math.max(0, gb - 9) * 0.75,
    29 + Math.max(0, gb - 24) * 0.5,
  ];
  return Math.round(Math.min(...plans) * 100) / 100;
}
for (const [sc, s] of Object.entries(scenarios)) {
  const dbs = (s.peak ?? s.branches) + 1;
  console.log(`Turso, ${sc}: $${turso(dbs, 1 + dbs * s.gb)} if a branch stores only its changes, ` +
    `$${turso(dbs, dbs * 1)} if every branch is a full 1 GB copy (plan fee included)`);
}
