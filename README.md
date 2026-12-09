# neon-branching-measured

Scripts and raw results for the DevOps Daily post
[Best Branching Databases in 2027](https://devops-daily.com/posts/best-branching-databases-2027):
how long a Neon branch takes at 40 MB and at 5 GB, whether it has the parent's data, how
long a suspended branch compute takes to wake, whether `expires_at` deletes a branch on
time, and when an idle compute shuts down. Plus a small cost model for 20 to 100 branches
on Neon, Xata, Supabase, PlanetScale and Turso.

## Results (9 December 2026, aws-eu-central-1, Postgres 18)

| Measurement | Result |
| --- | --- |
| Branch of a 40 MB parent, request to first query | median 1.92 s (10 runs, 1.37 to 2.00 s) |
| Branch of a 5.07 GB parent, request to first query | median 1.49 s (10 runs, 1.41 to 1.89 s) |
| Parent's rows on the branch | 20 of 20 |
| Wake a suspended branch compute, new connection + query | median 962 ms (5 GB parent, 10 runs), 937 ms (40 MB parent, 5 runs) |
| New connection + query on a running compute | about 330 ms (client outside AWS) |
| Branch with a 3-minute `expires_at` | deleted 39 s and 35 s after the deadline, compute removed |
| Compute with a 60 s suspend timeout | idle between 63 and 79 s after the last query |

Raw samples are in `results/`.

## Run it

You need Node.js 20.19 or newer, a Neon API key and an organization ID. The scripts read
them from the environment, so the key never appears on a command line.

```bash
npm install
export NEON_API_KEY=...        # better: load it from a file you do not commit
export NEON_ORG_ID=org-...
npm run setup                  # one project, main = "small" parent, plus a "large" parent branch
npm run seed -- small 0.1      # 100,000 rows, about 40 MB
npm run seed -- large 15       # 15 million rows, about 5 GB
npm run branch -- small 10
npm run branch -- large 10
npm run cold -- large 10
npm run expiry -- 3            # minutes until expires_at
npm run idle -- 60 6           # suspend timeout in seconds, minutes to watch
npm run report
npm run cleanup                # deletes the project
```

The large seed writes about 5 GB and uses a compute of up to 4 CU for a few minutes, which
is billed on paid plans. On the Free plan, projects are limited to 1 GB: seed less.

## Cost model

`npm run costs` prints the monthly cost of the branches in each scenario. Prices are list
prices read from these pages on 2026-12-09:

- Neon: https://neon.com/pricing and https://neon.com/docs/introduction/plans
- Xata: https://xata.io/pricing and https://xata.io/docs/core-concepts/scale-to-zero
- Supabase: https://supabase.com/docs/guides/platform/manage-your-usage/branching
- PlanetScale: https://planetscale.com/docs/postgres/pricing and https://planetscale.com/docs/vitess/schema-changes/branching
- Turso: https://turso.tech/pricing

The assumptions are comments at the top of `scripts/08-costs.mjs`. Change them to match
your team.

## License

MIT
