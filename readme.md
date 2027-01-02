# Product Tracking System

Electronic product tracking for the packing area. Replaces paper movement
sheets: records where filled pharmaceutical product is (received from filling,
cold-room storage, visual inspection, packing), calculates hold-time clocks
automatically, raises alerts when limits are approached or exceeded, keeps a
tamper-evident audit trail, collects electronic signatures, and produces
batch/inspection reports.

Built for the Hyderabad client. The sibling project for the Intas Ahmedabad
client lives in a separate repository — see `../AGENTS.md` and
`../docs/CLIENTS.md` in the parent workspace for porting rules.

## Stack

- **Next.js 15** (App Router + API routes), React 18, TypeScript
- **Prisma 6** + **PostgreSQL** (separate `app_owner` / `app_rw` roles)
- **Docker Compose** for dev and self-hosted production deploys
- Barcode scanning via keyboard-wedge input (ZXing), PDF reports via jsPDF

## Roles

| Role           | Scope                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Admin          | Users, groups & permissions, masters, barcode formats, workflow & hold-time rules, security policy, backups, system status |
| Initiator      | Create/edit binders, record movements, scan, reports, e-sign as Initiator                                                  |
| Department HOD | View binders, reports, review sign-off (own department only)                                                               |
| QA             | View binders, audit trail, approval sign-off, active-user report                                                           |

## Feature overview

- **Binders** — one tracking record per product lot/batch, with immutable
  movement events and field-level change audit
- **Hold-time engine** — configurable rules per workflow stage, OK / WARNING /
  EXCEEDED states, alert acknowledgement with remarks
- **Workflow designer** — admin-editable stages, transitions, hold-time rules,
  signature routing, terminology, barcode formats
- **Electronic signatures** — password re-authentication, routed
  Initiator → Review → Approval sign-off
- **Audit trail** — append-only, hash-chained, read-only viewer with integrity
  verification
- **Reports** — cold-room inventory, movement & hold-time, batch report (A4
  PDF), inspection record, active users
- **Deliveries & AQL inspection** workflows
- **Security** — Argon2 password hashing, lockout, idle/session lock,
  idempotency keys on writes, rate limiting

## Quick start (Windows dev)

Requires Docker Desktop.

```powershell
cp .env.example .env   # then fill in CHANGE_ME_* values with random hex
npm install
npm run stack:up       # Postgres + app on http://localhost:3100
npm run db:migrate:dev
npm run db:seed:auth:dev
```

Health check: `http://localhost:3100/api/health/ready`

`npm run stack:down` stops the stack (data preserved);
`npm run stack:reset` destroys the **dev** database volume.

## Production deploy (Linux)

Self-hosted via Docker Compose behind the client's TLS reverse proxy.
PostgreSQL is internal-only; only the proxy publishes a port.

```sh
git clone <repository-url> product-tracker
cd product-tracker
./install.sh
docker compose -f docker-compose.yml logs -f db migrate app
```

`install.sh` installs Docker if needed, generates `.env` (chmod 600) only when
absent, creates `/srv/pgdata`, builds images, and runs migrations. `update.sh`
fast-forwards and re-runs the same idempotent flow. Full details:
[README-DEPLOY.md](README-DEPLOY.md).

## Testing

```powershell
npm run test:unit      # vitest unit tests
npm run test:acid      # ACID/transaction tests inside compose
```

## Documentation

- [docs/RUNBOOK.md](docs/RUNBOOK.md) — operations, backups, drills
- [docs/DECISIONS.md](docs/DECISIONS.md) — architecture decision records
- [docs/CAPACITY.md](docs/CAPACITY.md) / [docs/ACID.md](docs/ACID.md) /
  [docs/QUERIES.md](docs/QUERIES.md) — capacity, correctness, and query notes
- [docs/PROTOTYPE-PLAN.md](docs/PROTOTYPE-PLAN.md) — original Stitch/Anti
  Gravitiy prototype plan (historical; the app is now a real backend)
- `AGENTS.md` — engineering rules for agents working in this repo
