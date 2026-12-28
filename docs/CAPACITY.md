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
  two large `IN` barcode lookups per call (~0.5 s solo, ~920 KB) — needs
  pagination before real volume.
- `/api/reports/cold-room-inventory` returns ~1 MB unbounded.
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
