# Stack runbook

## Development

- Start: `npm run stack:up`
- Seed development-only authentication fixtures into an empty directory: `npm run db:seed:auth:dev`
- Follow logs: `npm run stack:logs`
- Stop without deleting data: `npm run stack:down`
- Destructively reset the development volume: `npm run stack:reset`
- Readiness endpoint: `http://localhost:3000/api/health/ready`

The authentication seed creates demo departments, groups, and users using the existing demo password with Argon2id hashes. It is explicitly guarded for development and refuses to run if the database already contains an application user. Never run demo fixtures in production; production administrators must be provisioned through a separate controlled bootstrap process.

## Production

Run `./install.sh` for first deployment or update, then inspect with `docker compose -f docker-compose.yml ps` and `docker compose -f docker-compose.yml logs -f db migrate app`. PostgreSQL storage is `/srv/pgdata`; back it up using a PostgreSQL-consistent backup procedure before maintenance. Never run the dev reset command against production.

The app has no production host port mapping. Configure the client's TLS reverse proxy separately. Rotate `.env` credentials deliberately and update the database roles and service environment together.

Authentication routes require `APP_ORIGIN` to match the public application origin and `AUTH_SESSION_HMAC_KEY` to be a secret 32-byte value encoded as 64 hexadecimal characters. Generate a key with `openssl rand -hex 32`; never commit it. For production, `APP_ORIGIN` must use HTTPS. The Compose defaults keep the existing demo stack startable, but authentication requests fail explicitly until both values are configured. Changing the HMAC key does not invalidate already-issued sessions, but idempotency retries created with the previous key cannot reconstruct their session token. Coordinate key rotation with the authentication idempotency retention procedure.

The development Compose override fixes `APP_ORIGIN` to `http://localhost:3000` and enables `ALLOW_INSECURE_AUTH_COOKIE` for loopback-only local testing. The auth configuration rejects that flag for any non-loopback origin; do not copy it into production configuration.

Product movement, barcode resolution, binder traces, and crate changes use PostgreSQL. Apply schema changes only through the migration container as part of the stack deployment; do not run `prisma migrate dev` against production. Tray phase moves record a reason, stage history, and cold-room boundary events in one transaction. If a move fails, refresh/scan the tray again; a stale version is rejected rather than overwritten.

Cold-room destinations are identified by a location code beginning `CR-`. Tray moves into those rooms require an active Rack assigned to that location and persist its Rack ID separately from Equipment. Other destinations allow Equipment to be omitted; if supplied, it must be active and assigned to the destination. The Rack-reference migration adds nullable columns and does not backfill or rewrite existing Equipment IDs. Its two new indexes use `CREATE INDEX CONCURRENTLY` in separate migration files; if either concurrent index build fails, inspect/remove any invalid index before retrying the migration.

Existing `BND-` tray labels are not rewritten during deployment. An authorized barcode manager can reissue them from the batch's tray-label page with a required reason. This invalidates the old labels. After a successful reissue, download the updated A4 PDF, replace the physical labels, and verify a new `T-` code scans to the intended tray before the product is moved.

The user and group administration screens now require the PostgreSQL-backed session and the corresponding `user.manage` or `group.manage` permission. Their CRUD routes use CSRF and idempotency keys; user and group edits use version checks. New-user and reset-password temporary credentials are displayed after a successful operation. Keep `AUTH_SESSION_HMAC_KEY` stable through the seven-day idempotency replay window so a retried response containing an encrypted temporary credential can be decrypted. The API response, not the database record, is the only place where that temporary password is plaintext.

Once server authentication is enabled for users, an `audit.view` user can verify the hash chain with `GET /api/admin/audit/verify`. A valid chain returns `200`; any missing, modified, reordered, or head-mismatched entry returns `409` with the first detected failure. Run verification off-peak for a large history because it reads the full chain in a consistent `REPEATABLE READ` snapshot.

Idempotency replay lasts seven days. Schedule this cleanup daily from the Linux host:

```sh
sh db/maintenance/prune-idempotency.sh
```

The script connects as `app_rw`, commits each batch separately, and repeats until fewer than 5,000 rows are found. It uses the indexed expiry column and skips rows locked by concurrent requests. Do not retain response replay beyond the configured seven-day window; clients must generate a new idempotency key for later retries.

## HA stack (dev)

`docker compose -f docker-compose.yml -f docker-compose.dev.yml -f docker-compose.ha.yml up -d --build` runs PgBouncer (transaction pooling) -> 3 app replicas -> nginx `least_conn` on **:3100**. The dev override still maps the DB on 127.0.0.1:5433. Replica IPs are resolved once at nginx start; after scaling replicas, reload nginx (`docker exec cold-room-tracker-nginx-1 nginx -s reload`).

Write throttling is two-layered: nginx limits mutating methods to 10 r/s per IP (burst 30, `limit_req_status 429`) and the app enforces 60 mutations/min per user inside `authorizeAdminMutation`. Reads are unlimited at the edge. Auth routes (login/forgot/reset) have their own lockouts in `lib/auth/`.

## Email

Transactional mail (verify email/phone, password reset) uses `lib/email.ts` with transport priority `SMTP_*` -> Gmail OAuth (`GMAIL_CLIENT_ID`/`GMAIL_CLIENT_SECRET`/`GMAIL_REFRESH_TOKEN`) -> dev-log fallback (full emails incl. links appear in `docker logs`). See `docs/EMAIL.md` for SMTP onboarding and the Gmail token helper (`scripts/gmail-auth.mjs`). `EMAIL_FROM` sets the sender display name/address.

## Backups and restore

`GET /api/system/backups` lists JSON snapshots (auto every 15 min in production, 1 min in dev); `POST` creates a manual one; `POST /api/system/backups/[id]/restore` restores with password re-entry + Idempotency-Key. Restore wipes all sessions (users must log in again), never restores the audit hash chain, and upserts AppUser/Department rather than deleting them (AuditEntry RESTRICT + hash coverage). Snapshot/restore can take minutes on large datasets — the app relaxes `statement_timeout`/`idle_in_transaction_session_timeout` per transaction and nginx allows 600 s for `/api/system/backups`; do not reduce those timeouts. Verified drill (2026-12-28, dev laptop): restore of ~129k events completed in ~144 s with audit chain intact.

This snapshot mechanism is application-level point-in-time recovery, not a substitute for PostgreSQL-consistent backups (`pg_dump`/volume snapshots) — keep both.
