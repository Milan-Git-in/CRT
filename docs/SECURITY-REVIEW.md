# Security review — cold-room-tracker (2026-12-28)

Scope: `npm audit`, route authorization sweep (61 API routes), security
headers, session/mutation guard review. Dev-laptop sandbox; findings apply
to the shared codebase (port to `pharma-product-tracker` after fixes land).

## Findings

### Critical — Next.js 14.2.35 has unpatched CVEs

`npm audit` flags `next <=16.3.0-preview.10` (installed: 14.2.35, the latest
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

**Findings:**

1. **MEDIUM — inconsistent HOD department scoping (SPEC R7).** Reports,
   alerts, and pending signatures scope HOD users to their department, but
   `GET /api/binders` (full list), `GET /api/binders/[id]/trace`,
   `GET /api/binders/[id]/signatures`, and `GET /api/deliveries/[id]` do not.
   `hasAuthPermission`'s `resourceDepartmentId` parameter exists but is
   never passed. A department-scoped HOD with `binder.view` can read
   cross-department binder/tray/signature/delivery data.
   *Fix:* pass the binder's `departmentId` as `resourceDepartmentId` on
   object reads, and add a department filter to `getBindersList` for
   HOD-only users. Needs product confirmation that HOD should be
   department-blind on lists or scoped.
2. **LOW — missing permission checks on two reads.**
   `GET /api/deliveries/[id]` and `GET /api/binders/[id]/signatures` check
   only authentication, not any `*.view` permission. Any ACTIVE user can
   read them.
   *Fix:* add `requireSession(request, "binder.view")` /
   `"report.view"`-appropriate permission.

## Security headers (added)

`next.config.mjs` now sends on every route: `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` (camera self-only for the scanner), and a CSP
(`default-src 'self'`, Google Fonts allowed, `object-src 'none'`,
`frame-ancestors 'none'`). `'unsafe-inline'` remains for script/style
because Next.js emits inline bootstrap and React uses inline style
attributes — tighten with nonces if rendering becomes fully dynamic.

## Not covered / next pass

- No authenticated DAST scan (OWASP ZAP) run yet.
- Rate limiting beyond login lockout not reviewed (API-wide throttling
  absent — worth adding at the LB or middleware for write endpoints).
- Backup download/restore file handling and barcode generation reviewed
  only at the guard level.
