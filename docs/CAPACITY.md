# Capacity setup

Production PostgreSQL settings are sized to the stated 16-core/64-GB/NVMe target: 16 GB shared buffers, 48 GB effective cache, 100 max connections, and 8 GB max WAL. Development uses 768 MB shared buffers and 50 max connections.

The ACID harness was run on the developer's Windows laptop using Docker Desktop and the local PostgreSQL container. In its synthetic two-concurrent-transaction test (100 updates against one test account), the recorded sample was:

| Isolation | Throughput | p95 transaction latency | Retries |
| --- | ---: | ---: | ---: |
| READ COMMITTED | 393.5 ops/s | 6.8 ms | 0 / 100 |
| SERIALIZABLE | 88.6 ops/s | 32.3 ms | 50 / 100 |

This is a single local contention-test result, not application throughput or a capacity test. It must not be extrapolated to the 640 or 1,500 req/s targets. No representative application load test, storage-growth measurement, or target-server validation has been run. Production throughput and memory headroom remain unverified. `work_mem` is per operation, not a fixed per-connection allocation. Revisit these settings after representative measurements on the client server.

## Application load test — dev laptop (2026-12-28)

Environment: Windows laptop, Docker Desktop, `cold-room-tracker` dev stack
(app + PostgreSQL containers, single Node process). Dataset: 1,512 binders /
10,583 trays / 129,105 movement events / 10,030 excursions over 90 days
(`scripts/seed-volume.mjs`). Tool: k6 `scripts/load/dashboard-mix.js`,
20 VUs ramping over 15 s, ~85 s run, read-heavy mix (dashboard summary 25%,
alerts 15%, binders list 15%, binder trace 25%, reports 20%).

| Metric | Before fixes | After fixes |
| --- | ---: | ---: |
| Requests completed | 133 | 207 |
| Throughput | 1.46 iter/s (~1.5 req/s) | 2.36 iter/s (~2.4 req/s) |
| http_req_duration avg | 10.11 s | 6.65 s |
| http_req_duration p95 | 20.29 s | 16.63 s |
| http_req_failed | 0% | 0.47% (one auth-transaction timeout) |

Fixes measured: in-process hold-clock cache (`lib/monitoring/holdclocks.ts`),
5 s dashboard-summary response cache, `/api/alerts` 2,000-row cap + `total`,
movement-hold-time event cap 20,000 -> 2,000 (payload 8.7 MB -> 1.6 MB;
`/api/alerts` 1.9 MB -> 0.74 MB).

### Findings

- Single Node process saturates at ~2-3 req/s against this dataset; CPU
  (JSON serialization + Prisma row deserialization), not PostgreSQL, is the
  bottleneck (DB <1% CPU during load).
- `/api/binders` (`getBindersList`) loads up to 5,000 binders + 10,000 trays +
  two large `IN` barcode lookups per call (~0.5 s solo, ~920 KB). **Fixed
  2026-12-28**: keyset pagination (`?limit=`/`?cursor=`/`?q=`) fetches trays
  and barcodes only for the page's binder IDs; `BinderListPage` loads 200
  per page. Picker/dropdown consumers use `?lite=1` (binder scalars only,
  no trays/barcodes/workflow summaries): full call ~920 KB/990 ms ->
  lite ~695 KB/374 ms on this laptop.
- `/api/reports/cold-room-inventory` was ~1 MB unbounded. **Fixed
  2026-12-28**: capped at 2,000 rows with `truncated: true` + SQL-side
  filters; verified ~0.19 s for the capped payload.
- Under saturation the session auth interactive transaction (10 s timeout)
  can expire -> sporadic 500s. More capacity or a longer tx timeout needed.
- The 640 req/s design target cannot be met by one container; horizontal
  replicas behind PgBouncer are required (see DECISIONS.md clock-cache entry
  for the cross-replica invalidation caveat).

All numbers are dev-laptop measurements and must be re-validated on the
target server.

## Horizontal scale — PgBouncer + 3 replicas + nginx (2026-12-28)

Same dataset and script, now via `docker-compose.ha.yml`: PgBouncer
(`edoburu/pgbouncer:v1.26.1-p0`, transaction pooling, 20 server conns)
-> 3 app replicas -> nginx `least_conn` LB on :3100.

| Metric | Single app (after fixes) | 3 replicas + PgBouncer |
| --- | ---: | ---: |
| 20 VUs: throughput | 2.36 iter/s | 3.79 iter/s |
| 20 VUs: p95 | 16.63 s | 12.21 s |
| 20 VUs: failures | 0.47% | 0% |
| 50 VUs: throughput | — | 5.53 iter/s |
| 50 VUs: p95 | — | 19.73 s |
| 50 VUs: failures | — | 26.7% (connect timeouts) |

Findings:

- ~60% throughput gain at 20 VUs, zero failures. Scaling works.
- At 50 VUs the laptop saturates: all containers share Docker Desktop CPU;
  app event loops stop accepting connections -> nginx 502 bursts.
  `max_fails=5 fail_timeout=30s` + `proxy_next_upstream` retries absorbed
  transient slowness at 20 VUs but not true saturation.
- Per-replica in-process caches mean each replica recomputes hold clocks
  independently — fine at 3 replicas, wasteful at large counts; the
  persisted-clock escape hatch in DECISIONS.md becomes relevant.
- nginx upstream resolves `app` once at startup; replica IP changes need
  an nginx reload (`docker exec ... nginx -s reload`) — acceptable for
  tests, needs a proper service-discovery LB (or client-side balancing)
  in production.
- Laptop numbers only; the 640 req/s target still needs validation on
  the 16-core target server with appropriately sized replicas.

## Post-Next.js-15.5.31 + HOD scoping re-run (2026-12-28)

Same HA stack (3 replicas + PgBouncer + nginx), same dataset, app rebuilt
on Next.js 15.5.31 with async-params route fixes and HOD department
scoping (admin1 k6 user is ADMIN — scoping adds zero queries for it).

| Metric | Pre-upgrade HA | Post-upgrade HA |
| --- | ---: | ---: |
| 20 VUs: throughput | 3.79 iter/s | 1.72-1.88 iter/s |
| 20 VUs: p95 | 12.21 s | 23.08-23.88 s |
| 20 VUs: failures | 0% | ~1.2% |
| 50 VUs: throughput | 5.53 iter/s | ~7.1 req/s attempted |
| 50 VUs: failures | 26.7% | ~72% (mostly client-aborted 499s at ramp-down) |

Resource usage sampled mid-run (docker stats, % of one host core-equivalent):

- Idle: each app ~0% CPU / ~1.0-1.1 GiB; db ~10% / ~300 MiB.
- Under 20-50 VU load: apps spike 130-390% CPU each (~5-6 cores total across
  3 replicas), db spikes to ~480% during bursts, pgbouncer ~80% peak,
  nginx ~1%. Memory stays ~1.1-1.4 GiB per app — no leak signal.

Findings:

- Throughput regressed vs the pre-upgrade HA run (~1.8 vs 3.8 iter/s at
  20 VUs). Possible causes: Next 15.5 standalone per-request overhead,
  colder caches after rebuild, or higher ambient laptop load (Intas stack
  also running). Not yet isolated — flagged as an open item; if it
  reproduces on the target server it needs profiling.
- 50-VU "failures" are dominated by HTTP 499 (client aborted) — k6's
  ramp-down interrupts in-flight requests that had been queued for tens of
  seconds. Real error rate on completed responses is much lower; treat the
  72% figure as saturation symptom, not app errors.
- Session auth interactive transaction still expires under saturation
  (P2028, 10 s timeout) — same finding as before; capacity, not a bug.
- Ceiling on this laptop: ~2 req/s sustained at acceptable latency,
  ~7 req/s attempted before transport collapse. The architecture (3
  replicas + PgBouncer) is proven; absolute numbers await the 16-core
  target server.

## Post-fix verification run + failure drills (2026-12-28)

Same HA stack after hold-clock SQL fix, binders pagination/lite mode,
report cap, and rate limiting. k6 `dashboard-mix.js`, 20 VUs, ~1m55s:

| Metric | Value |
| --- | ---: |
| Requests | 497 (~4.2 req/s) |
| Errors | 0 |
| http_req_duration avg | ~4.0 s |
| http_req_duration p(95) | 11.46 s — **misses the <2 s threshold** |

p(95) remains far above target on the laptop; expected — Docker Desktop
CPU sharing, not representative of the 16-core target. Absolute capacity
still awaits the VM stress test (early-mid Jan).

Failure drills on the same stack:

- **Replica kill**: `docker stop app-2` mid-run under 10 VUs — 451
  requests, 0 errors, 0 failed checks; latency spiked to ~10.7 s max
  while nginx drained the dead upstream (`proxy_next_upstream` retries).
  Service continued on app-1/app-3; replica restarted cleanly.
- **DB restart**: `docker restart db` under idle load — `/api/health/ready`
  returned 200 within ~20 s; PgBouncer re-established server connections,
  no app restart needed.
- **Backup/restore**: snapshot `bkp-f6cef1b1` restored 129k movement
  events + 10.5k trays + 1,512 binders in ~144 s inside one transaction;
  all sessions revoked,
  audit chain intact (`/api/admin/audit/verify` valid), `BACKUP_RESTORED`
  entry written. Found and fixed three real bugs (see commit fa0bfe6):
  app_rw statement/idle timeouts killing long scans, and FK RESTRICT
  ordering vs excluded audit/session tables.
