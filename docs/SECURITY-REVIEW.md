# Security review — cold-room-tracker (2026-12-28)

Scope: `npm audit`, route authorization sweep (61 API routes), security
headers, session/mutation guard review. Dev-laptop sandbox; findings apply
to the shared codebase (port to `pharma-product-tracker` after fixes land).

## Findings

### Critical — Next.js 14.2.35 has unpatched CVEs

`npm audit` flagged `next <=16.3.0-preview.10` (installed: 14.2.35, the latest
14.2.x). Advisories include unauthenticated RCE in the Image Optimization
API (AVIF/SVG), cache poisoning, request smuggling, and multiple DoS vectors.

- The app does **not** use `next/image` or `remotePatterns`, which removes
  the most directly reachable RCE surface, but the framework itself is
  unpatched.
- **Remediation:** upgrade to a patched Next.js line (15.5.x+ / 16.x).
  This is a breaking change — route handlers use synchronous `params`
  (Next 15+ requires `await params`) and the app relies on pages re-exported
  into `src/app`. Schedule as its own workstream; do not mix with feature
  work. Re-run `npm audit` after upgrade.

### High — transitive deps (mostly build/dev-only)

- `postcss` (via next) — build-time only.
- `deepmerge-ts`, `effect` (via `@prisma/config`) — Prisma CLI only, not in
  the runtime request path.
- `tinypool` (via vitest) — critical proto-pollution→RCE gadget, but only in
  the test runner; fix needs vitest 5 (breaking). Dev-only exposure.

### Fixed in this pass

- `dompurify` → 3.5.2, `vitest` → 3.2.7 via `npm audit fix` (11 → 9 vulns).

## Authorization / IDOR review

**Good:**

- All 61 API routes require a session except `auth/login`, `auth/logout`,
  `auth/session`, and `health/*` (intended public surface).
- Every mutation goes through `authorizeAdminMutation`: same-origin check,
  CSRF token, mandatory `Idempotency-Key`, permission check, then an
  idempotent transaction with audit append.
- AQL undo is ADMIN-only; backup restore requires `backup.manage` +
  password re-entry; alert ack verifies the tray's department;
  login locks after 5 failed attempts (Argon2id hashing).

**Findings (status after 2026-12-28 fixes):**

1. **MEDIUM — inconsistent HOD department scoping (SPEC R7). — FIXED.**
   Product confirmed HOD users must see only their own department.
   `hodScopeDepartmentId()` (lib/auth/user.ts) now scopes:
   `GET /api/binders` + `detail-bootstrap` (department filter in
   `getBindersList`), `GET /api/binders/[id]/trace`,
   `GET /api/binders/[id]/signatures`, `GET /api/deliveries` (deliveries
   with ≥1 item in the department) and `GET /api/deliveries/[id]`
   (403/404 when no item belongs to the department). Verified live:
   hod1 (dept-packing) sees 345 binders, all dept-packing; admin sees
   1,512 across 4 departments; cross-department trace/signatures → 404.
2. **LOW — missing permission checks on two reads. — FIXED.**
   `GET /api/deliveries` + `GET /api/deliveries/[id]` and
   `GET /api/binders/[id]/signatures` now require `binder.view`.
3. **INFO — framework CVEs.** `next@14.2.35` carried unpatched critical
   CVEs; upgraded to `next@15.5.31` (async `params` migration applied to
   all dynamic routes). `npm audit` still reports 9 vulns, all
   dev/build-tooling transitive deps (vitest/tinypool chain) — none ship
   in the production runtime image.

## Security headers (added)

`next.config.mjs` now sends on every route: `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` (camera self-only for the scanner), and a CSP
(`default-src 'self'`, Google Fonts allowed, `object-src 'none'`,
`frame-ancestors 'none'`). `'unsafe-inline'` remains for script/style
because Next.js emits inline bootstrap and React uses inline style
attributes — tighten with nonces if rendering becomes fully dynamic.

## npm audit status (2026-12-28, after Next 15.5.31)

9 remaining advisories, all in dev/build tooling and **not reachable in the
production runtime image** (the runner stage ships only `.next/standalone`):

- `tinypool`/`@vitest/mocker`/`vitest` chain — test runner only
  (`npm run test:unit` on dev machines); fix needs vitest 5 (breaking).
- `deepmerge-ts`/`effect` via `prisma`/`@prisma/config` — CLI/migrate-time
  only, not loaded by the app at runtime.
- `postcss` nested under `next` — build-time only; resolved by the Next 16
  upgrade.

Real fix is Next 16 + vitest 5 major upgrades — deferred until after client
UAT; revisit during the Intas port.

## OWASP ZAP baseline scan (2026-12-28, dev laptop HA stack)

Ran `zap-baseline.py` from `ghcr.io/zaproxy/zaproxy:stable` against
`http://host.docker.internal:3100` with a replacer injecting a valid
`pts_session` cookie (authenticated spider, 21 URLs). Result: **0 FAIL**,
59 PASS, 9 warning categories:

Fixed in response:

- `Server` version leak → `server_tokens off` in `docker/nginx.ha.conf`
  and nginx bumped `1.27.5-alpine` → `1.30.9-alpine` (stable branch,
  current release line).
- `X-Powered-By` leak → `poweredByHeader: false` in `next.config.mjs`.

Accepted / informational (documented, not fixed):

- CSP `script-src 'unsafe-inline'` — required by Next.js inline bootstrap;
  nonce-based tightening tracked as future work.
- SRI attributes missing on `/_next/static` chunks — Next.js does not emit
  SRI; chunks are same-origin and integrity-protected by TLS at deploy.
- COEP/Permissions-Policy extras and "modern web app" heuristics —
  hardening niceties, low value for an intranet self-hosted app.
- "Dangerous JS functions" in a Next.js runtime chunk — framework code,
  not application code.

Limitations: baseline spider only (no AJAX spider / active scan), so API
routes were not exercised by the scanner. Authenticated active scanning
and a proper two-user IDOR retest remain for the VM-phase review.

## Not covered / next pass

- No authenticated active DAST scan (ZAP baseline was passive-only).
- Rate limiting beyond login lockout not reviewed (API-wide throttling
  absent — worth adding at the LB or middleware for write endpoints).
- Backup download/restore file handling and barcode generation reviewed
  only at the guard level.
