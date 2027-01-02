# Setup decisions

## Profile navigation and contact editing (2026-12-29)

Expose the existing `/profile` page in the Account sidebar for ADMIN,
INITIATOR, HOD, and QA, with no administration permission requirement.
Reuse the existing profile and verification APIs rather than adding a second
account editor. Users can update their email, request email confirmation of
a phone number, remove a linked phone, and open password change. Identity,
department, and group membership remain read-only here.

The UI disables phone linking until work email is verified, shows the pending
number after requesting confirmation, and offers a retry on profile-load
failure. Pending-number feedback is local to the page: the existing GET API
does not expose outstanding tokens. Revisit this if persistent pending-link
status is required. Phone confirmation uses email, not SMS, and does not
establish possession of the phone. No backend verification rules changed.

| Choice | Alternatives | Trade-off | Revisit when |
| --- | --- | --- | --- |
| PostgreSQL `18.7-trixie`, pinned by patch tag | Floating `18`, Debian bookworm | Keeps the dev/server major and Debian stable base aligned; patch updates are deliberate | A newer PostgreSQL 18 patch is qualified |
| Prisma `6.19.3` with URL datasource and a `pg`-style URL pool | Prisma 7 adapter configuration | Uses the stable URL-based Prisma 6 path; `connection_limit` is explicit per Node process | Prisma 7 migration is planned and tested |
| `app_owner` runs migrations; `app_rw` is runtime DML-only | Shared migration/runtime login | A role boundary prevents the app process from applying DDL | Additional service accounts or schemas are introduced |
| Production data uses `/srv/pgdata`; development uses a named Compose volume | Same volume layout on both OSes | Linux production storage path is explicit while Windows Docker Desktop manages its dev volume | The production storage device/mount layout is finalized |
| Development database is named `pharma`; its HBA rules are explicit | Dynamic HBA generation | Prevents widening database access accidentally; changing the database name requires changing the matching HBA entries | A configurable database name is required |
| Keep existing business IDs as text and map them explicitly | Replace all IDs with database-generated numeric IDs | Avoids changing UI/API identifiers; new services remain responsible for supplying IDs | A separately approved ID migration is planned |
| Use one `Pallet` record for the physical container represented by both legacy Pallet and StorageCrate DTOs | Keep two tables or merge the screens | Avoids duplicate physical-container state; adapters must preserve the existing screens and their filtering | Product owners decide that the concepts have different lifecycles |
| Treat PostgreSQL as the source of truth for product barcode resolution, binder traces, tray movement, and crate operations; require idempotent, audited transactions for writes | Keep the movement console on browser-local mock data or dual-write to localStorage and PostgreSQL | Prevents scans from resolving to a separate browser dataset and keeps movement, crate assignment, cold-room events, and audit history atomic; old browser-local demo data is not migrated automatically | A separately approved offline workflow or controlled legacy-data migration is required |
| Reissue existing `BND-` tray labels only through an explicit, reason-required audited operation | Rewrite labels during deployment or keep two active barcode aliases | Avoids silently invalidating physical labels; after a confirmed reissue, old codes stop resolving and replacement labels must be printed | Label-retention policy requires old and new codes to resolve concurrently |
| Preserve Binder placement references and Pallet row/location/rack references as independent nullable fields | Normalize them into a single exclusive placement | Avoids losing existing combinations while placement semantics are still being confirmed; application services validate supported combinations | A complete placement rule is approved and existing data is checked |
| Store barcode allocations in one registry keyed by entity type and ID, with a unique canonical value | Put independent unique barcode columns on each entity or add a shared barcode-owner supertype | Enforces cross-entity uniqueness without duplicate barcode fields or extra hierarchy tables; the typed owner key is polymorphic, so services must create/delete it transactionally and integrity checks must detect orphan owners | Database-enforced owner foreign keys become a requirement |
| Give trays their own `T` barcode format and sequence instead of reusing the binder format | Keep `BND` labels for both and depend on every reader sharing the same data source | The distinct prefix makes tray labels recognizable and prevents future format-level confusion; already-issued allocations are not rewritten automatically | Barcode governance approves a different tray namespace or existing labels are reissued through an audited workflow |
| Store case-folded canonical keys beside displayed user IDs, lot numbers, and batch numbers | Use case-sensitive uniqueness or change display values | Preserves display values while enabling case-insensitive uniqueness; check constraints must bind each key to its source value | Canonicalization rules change |
| Keep used workflow stages and route definitions through retirement/versioning | Edit or delete historical configuration in place | Preserves references from live and historical records; old versions require explicit lifecycle handling | Configuration retention requirements are finalized |
| Store timestamps as PostgreSQL `timestamptz` and keep audit/movement snapshots | Store local wall-clock timestamps or infer missing history | Avoids timezone ambiguity and fabricated history; presentation timezone remains a UI setting | Display timezone and retention policy are approved |
| Use Argon2id hashes, hashed opaque session tokens, and database-backed revocation | Reuse browser-local demo authentication | Makes server-side authentication possible without migrating demo credentials; password reset/provisioning policy remains to be finalized | Account provisioning and lockout policies are approved |
| Derive opaque session tokens with HMAC from a required 32-byte idempotency key and server secret | Store a replayable token in the idempotency response or issue a new token on retry | A retry reconstructs the same token while PostgreSQL stores only its SHA-256 hash; idempotency responses contain only the session ID. Rotating the HMAC key invalidates retries for older idempotency rows, not existing sessions | A versioned key-rotation and idempotency-retention procedure is defined |
| Retain idempotency records for seven days from the original operation | Keep them indefinitely or expire them sooner | Preserves a week-long retry window while bounding table growth; clients must use a new key after expiry and cleanup can be run in indexed batches | Incident recovery practice or measured table growth shows that a different retry window is needed |
| Integrate server sessions and user/group administration as one identity cutover | Wire login alone into the localStorage-backed application | The directory screens now use server-derived identity and permissions, avoiding a partially authenticated UI; other business-data modules outside the PostgreSQL-backed movement/storage scope remain on their existing provider | Remaining business modules are migrated and their client-supplied actors are removed |
| Record audit hash version, prior hash, current hash, and a serialized chain head | Keep only a mutable audit list | Supports verification and transactionally ordered appends; runtime role grants and canonical payload implementation are separate required work | Audit retention, backup verification, or canonical format changes |
| Use screen-level bootstrap operations for binder detail and user/group administration; aggregate tray counts in one pass | Keep independent initial reads for each panel; rescan all trays for every binder | Removes redundant initial reads; both directory and binder-detail bootstraps are PostgreSQL-backed, while binder selection remains bounded but unpaginated and query latency is unmeasured | Binder count approaches the existing cap or representative query plans show the selector/trace needs pagination |
| Move user/group administration screens to authenticated PostgreSQL routes, with DB-derived authorization and optimistic versions | Continue localStorage CRUD or trust a client-supplied actor | The server session determines the actor and permissions; each profile/group write and its audit append are one transaction. User and group versions reject stale edits. Other business modules remain on their existing provider for now. | Directory pagination/search is needed, a new lifecycle rule is approved, or the remaining business-data cutover is scheduled |
| Encrypt temporary passwords inside idempotency response records using a key derived from the auth HMAC secret | Persist plaintext replay bodies or return a new password on retry | A retry with the same key can recover the same temporary password while the encryption key is unchanged, without plaintext at rest; rotation of `AUTH_SESSION_HMAC_KEY` prevents decrypting older replay payloads. The browser only displays the password in the temporary-password dialog. | A dedicated key-version/rotation scheme is introduced or temporary credentials move to an out-of-band delivery process |
| Derive batch-report inspected-vial totals from tray quantity and current inspection status, grouped by current stage; derive cold-room exposure from each tray's UNLOAD-to-next-LOAD intervals | Treat tray count as vial count, infer historical stage inspection quantities, or report a batch-wide elapsed interval | Uses recorded quantity and movement timestamps without inventing per-stage inspection history; an active excursion is measured through report generation, while missing quantities or unmatched events remain explicit. This is a report calculation only and does not add historical per-stage counts to the data model. | Per-stage inspected quantities are recorded explicitly, movement events gain validated cold-room excursion boundaries, or the approved inspection attribution rule changes |
| Equipment assignment is optional at batch creation; when supplied by an API caller it must still be active and assigned to the selected location | Require equipment before a usable equipment assignment exists, or discard all equipment data | Allows intake at stages without equipment while preserving validation and event snapshots when equipment is known; existing nullable database fields need no migration | Intake policy requires equipment for a particular location or stage |
| Treat a movement destination whose location code starts with `CR-` as a cold room and require an active Rack assigned to that room; Equipment remains optional at other locations | Store Rack IDs in the Equipment foreign key, or require Equipment for every location | Separate nullable Rack references on trays and movement events preserve foreign-key correctness and history without guessing a mapping from existing Equipment records; cold-room matching follows the agreed code convention | Location-code governance changes, non-cold-room rack placement is introduced, or an explicit mapping for legacy Equipment records is approved |
| Derive hold clocks and alerts from immutable `MovementEvent`s at read time instead of storing clock state | Persist running clocks updated by a scheduler or movement hook | Clocks can never drift from the event log and need no reconciliation job; cost is a bounded recompute per alerts request (`MAX_EVENT_ROWS` cap per tray) | Clock volume or request rate makes recompute too expensive; then persist derived clocks with an event-driven invalidation |
| Persist alert acknowledgements in `AlertAck` keyed by `clockKey` (`trayId\|ruleId\|startedAtMs`) | Store ack on a stored clock row or in the audit log only | The clock identity is stable across recomputes, so acks survive restarts and attach to the exact excursion; ack requires remarks and writes its own audit entry | Clock identity scheme changes or ack needs richer workflow states |
| Store backup snapshots as a single JSON payload per business table inside `backup_snapshots` with a canonical SHA-256 checksum | Write per-table dump files to disk or use `pg_dump` artifacts | Snapshot/verify/restore stay inside one transaction boundary and the same DB the app uses; restore can wipe sessions and preserve audit history atomically | Snapshot size outgrows comfortable JSONB/JSON handling or off-site archival is required |
| Gate restore on password re-entry plus a mandatory reason, then revoke all sessions | Trust the existing session or require a second approver inline | Matches 21 CFR §11.200 re-authentication; session wipe forces re-login so restored state is only touched by verified identities | Dual-authorization workflow is formally required for restores |
| Return a SHA-256 `checksum` of the canonical report payload and record every render/export as `REPORT_PRINTED` audit | Hash rendered HTML or skip print auditing | The checksum binds the exact data rows returned to the client; the audit entry satisfies the print-log requirement without storing artifacts | Report formats need cryptographic signing beyond integrity checksum |
| Make `src/app/*/page.tsx` router entries thin re-exports of the wired `src/pages/*` implementations | Duplicate page code under `src/app` | One source of truth per screen; the App Router copies exist only because HashRouter imports them | Pages need route-segment-specific behavior |
| Model post-packaging shipment identity as `Delivery` + `DeliveryItem` records with a free-text unique `code` (`IN101`, `CA123`, `631` all valid), separate from binder/tray/barcode identity | Add a `deliveryId` column to `Binder`/`ProductTray`, or fold the code into the product code | Shipment identity is mutable (returns/reshipments) while product identity and all scanning/trace/hold-clock logic stay untouched; `codeCanonical` (trim+lowercase) enforces case-insensitive global uniqueness via a UNIQUE constraint | Delivery codes need per-territory scoping, hierarchical codes, or barcode symbology |
| Gate delivery contents to trays that are delivery-ready — current stage `kind = END`; OR current `PROCESS` stage that has a configured transition into an END-kind stage (the packing stage, identified structurally so renames don't break it — packing happens because there is an order, so the delivery/sticker assignment belongs there); OR current `STORAGE` stage whose most recent `STAGE_ENTER` for a *different* stage was END-kind (packed-then-returned-to-cold-room) — resolved via `MovementEvent` history; whole-binder items require every tray ready; contents immutable after creation; mutations INITIATOR-only with mandatory-reason audit entries | Allow edits at any stage, editable contents, current-stage-only END check, or a dedicated `delivery.*` permission | Trays circulate non-linearly (VI → cold room → packing → cold room → packed → cold room → delivery), so current stage alone can't identify shippable goods; `binder.stageId` is static post-creation so binder items delegate to per-tray checks; role check is server-side so ADMIN cannot bypass it | Partial-tray shipments or multi-stage dispatch windows are required |
| Model the workflow as fully reversible: every stage can return to cold room and each adjacent pair is bidirectional (packed → packing "unpack", packed → cold room), applied as `WorkflowTransition` rows + `SEED_STAGES` | Keep a linear chain or add a dedicated Delivered stage | Client requirement: real pharma flow is non-linear — trays go back to cold room between phases and packed goods can be unpacked; Packed remains the END-kind stage so deliveries/AQL gates are unchanged | Workflow needs enforced sequencing or regulatory stage-locking |
| Record AQL checks in an append-only `AqlCheck` table (outcome, sampled trays with per-tray vials taken, remarks, signer, snapshot of pre-failure tray inspection state, undo marker); eligibility = every tray `INSPECTED` and none at an `END`-kind stage — stage position deliberately ignored because trays move back and forth between cold room and inspection | Reuse `Signature`/sign-route infra, store outcome on the Binder, or gate on workflow-stage order | Trays revisit cold room/VI non-linearly, so "all trays fully inspected" is the only reliable gate; per-tray `vialsTaken` records diluted samples and decrements `quantity`/`inspectedVialCount` atomically (vials are consumed on PASS and FAIL alike); the post-dilution snapshot keeps ADMIN undo exact without restoring consumed vials | AQL becomes a configurable workflow stage or needs vial-level (not tray-level) sample tracking |
| Suggest the standard AQL draw — top 2 / middle 2 / bottom 2 trays by tray number — pre-selected in the sign dialog; QA may adjust the selection | Random sampling, or no suggestion | Matches the client's stated sampling plan; suggestion only, selection stays free | Client changes the sampling plan (configurable draw rules) |
| Require Argon2id password re-entry for both AQL sign-off (QA role) and undo (ADMIN role only, FAIL records only, once) | Trust the session or allow QA self-undo | Client requirement: results are unrevertable; password re-entry matches the backup-restore pattern and binds the human to the irreversible act | Regulatory requirement for second-person approval instead of password |

The database tuning in `db/postgresql.conf` is the supplied 16-core/64-GB target, not a measured recommendation for another server. Development uses a separate reduced-memory config.
| Per-batch hold-time limit override lives on `Binder.holdLimitMinutes` (nullable minutes); when set it replaces `limitMinutes` for every hold clock derived from that batch's trays, and `limitOverridden` marks the clock in reports | Per-rule per-batch limits, or a separate override table | One override per batch matches the client's "different products/batches have different limits" ask without complicating the rule model; clocks stay derived from movement events so nothing is stored twice. A batch with multiple applicable rules gets the same override on each — acceptable because rules are already product/stage-scoped | Per-batch limits must differ per rule, or overrides need QA-approval workflow |
| Override changes require `binder.edit`, a mandatory reason (>=5 chars), optimistic `version` check, idempotent mutation, and a `BINDER_HOLD_LIMIT_CHANGED` audit entry with old/new values | Allow initiators to set it at creation without audit, or make it admin-only | Matches the tray-update mutation pattern; audit trail captures who extended/shortened a batch's limit | Client requires QA sign-off or role-specific limits |
| Model corridor transit as a `CORRIDOR`-kind workflow stage that bypasses `nextStageIds` reachability (any stage <-> corridor, corridor -> any non-corridor stage) | A dedicated transit flag on trays, or hard-coded corridor logic in the move engine | Keeps corridor a normal configurable stage (visible in designer, hold-time triggers still apply) while exempting it from linear reachability like cold-room returns already are; corridor->corridor stays forbidden | Corridor needs per-location variants or restricted entry/exit rules |
| Snapshot vial counts on UNLOAD/LOAD boundary events and require inspected+uninspected counts (plus optional dilution vials) when a cold-room return closes an excursion; dilution requires the tray to be fully inspected | Free-text remarks only, or a separate excursion table write | MovementEvent is already the immutable history every report derives from, and DB CHECK constraints keep snapshots consistent; the existing `ColdRoomExcursion` row continues to track open/closed state | Excursion records need QA sign-off workflow or per-vial (not per-tray) tracking |
| Pair UNLOAD->LOAD events per tray for the inspection-record report; a LOAD with no preceding UNLOAD is a first cold-room entry and is ignored, while double-UNLOAD orphans flag `historyIncomplete` | Trust the `ColdRoomExcursion` table rows alone, or treat orphan LOADs as corruption | First-entry LOADs are legitimate and would flag every batch that started inside a cold room; genuinely orphaned boundaries still surface via the incomplete flag | Event log retention or boundary semantics change |
| Serve the initiator floor board from `GET /api/dashboard/summary` (bounded aggregates: tray/cold-room counts, open `ColdRoomExcursion` rows, today's movement counts, last 15 events) plus the existing workflow-occupancy and hold-clock report calls | Reuse only the report endpoints, or add websockets/push updates | One read-only aggregate endpoint keeps the dashboard to three parallel requests; live timers tick client-side from `startedAt` so no polling is needed for durations; 60 s silent refresh bounds staleness | Dashboard latency or request volume demands caching, or users need sub-minute freshness for excursions/clocks |
| Exempt STORAGE-kind stages from hold clocks: `effectiveHoldRules` in `lib/monitoring/holdclocks.ts` drops any rule whose `startTrigger` is `STAGE_ENTER:<storageStageId>` | Keep timing cold-room dwell with a realistic limit, or exempt at the dashboard layer only | Cold room is where trays legitimately stay; a 60-minute seed limit made every stored tray EXCEEDED. Filtering at rule level fixes clocks, alerts, HOD/QA dashboard and reports consistently; rules measuring time *until* storage or *outside* it still run | Client wants max cold-chain storage time enforced — then model it as a separate storage-age metric, not a stage hold clock |
| Hide cumulative time outside cold room from Hyderabad reports and dashboard aggregates while keeping excursion recording, UNLOAD/LOAD custody events, and cold-room return gates | Remove the `ColdRoomExcursion` table and excursion logic entirely, or keep showing durations | Client scope excludes cold-room time tracking, but the data is still written for audit/backup and the return-to-cold-room vial-count gate stays; only presentation and unused API aggregates were removed (`BatchReportPrintPage`, `InspectionRecordPrintPage` time column/cumulative row, `summarizeColdRoomTime`, dashboard `openExcursions`/`timeOutsideToday` fields) | Client later requires the metric — restore from the Intas sibling or git history; if excursion *recording* should also stop, that is a deeper change needing migration approval |
| Cache derived hold clocks in-process, invalidated by a `(COUNT(*), MAX(at))` probe on the append-only `MovementEvent` table; open clocks are re-aged on every read via `levelFor` | Recompute per request (original), or persist clocks to a table | Recompute scanned every tray plus up to 50k events per call and was the dominant cost under load; the probe is ~165 ms at 129k events and any insert/delete changes count or max. Bounded staleness (60 s) covers rule/config changes; explicit `now` and transaction clients bypass the cache | Clocks need sub-second freshness after non-event writes, or the cache must be shared across replicas (then move invalidation to Postgres `LISTEN/NOTIFY` or a version table) |
| Cap `/api/alerts` payload at 2,000 severity-sorted alerts and return the true `total` alongside | Return all alerts (5,089 rows / 1.9 MB observed), or paginate with cursors | The UI consumes the head of the severity-sorted list plus a count badge; unbounded payload was the second-largest response in the app. `total` keeps badge counts exact; `truncated` flags the cap | Alert volumes grow past the cap in normal operation — then add cursor pagination and per-level filters |
| Cap movement-hold-time report events at 2,000 rows (`MAX_REPORT_EVENT_ROWS`) separate from `MAX_REPORT_ROWS` | Keep 20k events per report (8.7 MB observed) or require a mandatory date range | The report's purpose is hold-clock status; the embedded event context dominated payload size. `truncated` already signals incompleteness; callers needing full history should use a date range | Reports need complete event export — then move bulk export to a streaming/async job |
| Cache `GET /api/dashboard/summary` responses for 5 s, single-flight, keyed by `userId|feedRole|actor` | Cache globally or not at all | The endpoint fans out to ~9 queries plus the hold-clock computation; identical concurrent requests repeated identical work. Key includes userId because INITIATOR/ADMIN feeds are own-events scoped; 5 s staleness is bounded and `generatedAt` still reflects generation time | Dashboard needs fresher-than-5 s movement feed — then shorten TTL or switch to client polling of a delta endpoint |
| Route app traffic through PgBouncer in transaction pooling mode (`edoburu/pgbouncer`, `POOL_MODE=transaction`, 20 server conns) with `pgbouncer=true` on the runtime `DATABASE_URL` | Session pooling, or no pooler | Runtime role `app_rw` is DML-only and the app holds no session state (sessions live in `AuthSession`); `pgbouncer=true` disables Prisma prepared statements which are unsafe across pooled connections. Migrations keep a direct `app_owner` connection | Prepared-statement or session-feature requirements appear, or pooler metrics show transaction-mode queuing |
| Scale the app as N stateless replicas behind an nginx `least_conn` LB (`docker-compose.ha.yml`, dev/load-test only) | Single container, or Docker Swarm mode | Sessions are DB-backed and per-replica caches have bounded staleness, so replicas are interchangeable; nginx resolves the compose `app` alias to all replica IPs. 3 replicas gave ~60% throughput at 20 VUs on the dev laptop | Production needs proper service discovery/health-checking LB (client infra), or sticky-session requirements emerge |
| Ship baseline security headers (nosniff, DENY framing, Referrer-Policy, Permissions-Policy, CSP with self + Google Fonts) on all routes | No headers, or nonce-based CSP | Self-hosted SPA + JSON API with no external resources except Google Fonts; `'unsafe-inline'` retained for Next.js bootstrap scripts and React inline styles — nonce CSP needs dynamic rendering everywhere and is a later hardening step | CSP violations appear in the browser, fonts are self-hosted, or the app adopts middleware nonce injection |
| Upgrade Next.js 14.2.35 -> 15.5.31 in the Hyderabad sandbox | Stay on 14.2.x, or jump to 16.x | 14.2.35 carries critical unpatched CVEs (image-optimizer RCE, cache poisoning, smuggling); 15.5.31 clears all framework advisories while staying on React 18. Required changes were limited to async `params` in 9 route handlers — pages are thin re-exports with no server-component params usage. Verified: production build, all routes 200, unit tests pass | Port to Intas after UAT here; Next 16 remains available later (React 19, deeper breaking changes) |

## User onboarding identity: email + phone verification (2026-12-28)

**Choice:** self-service onboarding — admin-created temp password -> forced
password change -> `/onboarding` requires a verified work email; optional
phone bound via email-confirmed token. Password reset is token-email based
(single-use, hashed, expiring). Public `/api/users/[id]` profile exposes
verified contact details to any authenticated user; actor names in binder
trace and record audit link to it.

**Alternatives:** SMTP-only reset without onboarding gate (rejected —
email is required for enrollment anyway); showing old password on reset
(rejected — Argon2id hashes are one-way, impossible by design); SMS phone
verification (rejected — no SMS gateway; email-to-verified-Gmail confirms
identity instead).

**Trade-offs:** all existing users have `onboardingCompletedAt = NULL` and
are gated into onboarding on next login. Email transport defaults to
dev-log until SMTP/Gmail credentials exist (docs/EMAIL.md). Phone is
"verified" only in the sense that the bound Gmail confirmed it — it is
asserted data, not SMS-verified.

**What would change it:** client SMTP relay details (port docs/EMAIL.md),
an SMS gateway, or a decision that email should stay optional.

## Hold-clock correctness: per-tray event windows (2026-12-28)

**Choice:** `computeAllHoldClocksUncached` now fetches movement events via SQL
`ROW_NUMBER() OVER (PARTITION BY "trayId" ORDER BY "at" DESC, "id" DESC)`,
filtered to trigger-matching types/stages only, capped at
`MAX_EVENTS_PER_TRAY = 500` newest events per tray (`rn <= 501` fetched so
truncation is detectable). `findClockForTray` (single-tray ack path) fetches
newest 50k instead of oldest.

**Alternatives:** keep the global oldest-50k window (rejected — at 129k events
it silently excluded all recent movements, producing wrong compliance clocks);
persisted clocks table (rejected for now — bigger change, revisit if the
500-event/tray window or per-replica recompute becomes a bottleneck).

**Trade-offs:** a tray with >500 trigger events loses its oldest history —
open clocks stay correct (they depend on the newest events) but very old
closed-clock detail can be absent; `truncated` flag already surfaces this.
Trigger filtering is lossless for clocks because non-trigger events cannot
affect them.

**What would change it:** trays regularly exceeding 500 trigger events, or
clock consumers needing full-history reconstruction — then move to persisted
clocks or per-tray archival windows.

## `/api/binders` keyset pagination (2026-12-28)

**Choice:** `GET /api/binders` returns `{ binders, nextCursor, total }` ordered
by `(createdAt DESC, id DESC)`; `?limit=` (max 500) + `?cursor=` page through
results, `?q=` filters product/lot/batch server-side. Tray rows and barcode
lookups are fetched only for the page's binder IDs. `BinderListPage` loads
200/page with a "Load more" button and debounced server-side search; the k6
mix now calls `?limit=200`.

**Alternatives:** OFFSET pagination (rejected — degrades on big tables);
leaving the endpoint unbounded (rejected — ~0.5 s / 920 KB per call at
1.5k binders, and it scales with total history); a separate picker endpoint
for dropdown consumers (deferred — picker pages still fetch the full list,
which is correct but not yet cheap).

**Trade-offs:** response shape changed from `Binder[]` to a page object — all
8 UI consumers updated. Un-paginated calls still return up to
`MAX_BINDER_ROWS` (5,000) for picker correctness. Text search uses
case-insensitive `contains` on Binder columns only — barcode search stays on
the dedicated lookup box (BarcodeAllocation is a separate table).

**What would change it:** picker/dropdown consumers need a lightweight
`?fields=` projection or dedicated `/api/binders/options` endpoint; barcode
search inside `?q=` needs a BarcodeAllocation join.

## Redis / distributed infrastructure — deferred pending VM stress test (2026-12-28)

**Choice:** no Redis or external cache in the current architecture. Sessions
live in `AuthSession` (Postgres), rate limits are DB counters, the hold-clock
cache is in-process per replica behind PgBouncer transaction pooling.

**Why deferred:** the measured bottleneck is app CPU (JSON serialization +
Prisma deserialization), not session lookups or cache misses. Postgres sat
<1% CPU under load. Adding Redis now would be infrastructure without a
measured need.

**When it becomes required:** at the 640 req/s design target, replica count
is estimated at ~10-30 (per-replica ceiling unknown until the cloud VM
stress test, expected early-mid Jan). At that scale these become justified:

- Redis (or DB-backed) session store — session writes become meaningful load
- Distributed rate limiting — per-process counters don't work across
  20+ replicas; enforce at LB or Redis sliding window
- Shared hold-clock cache or persisted clocks — per-replica recompute
  across 30 replicas is wasteful (escape hatch already noted above)

**What would change it:** VM stress-test numbers showing per-replica
req/s ceiling, or client infra constraints (e.g. they already run Redis).

## Reports consolidated in the hub; XLSX export; excursion pairs as report section (2026-12-29)

**Choice:** the Reports Hub (`/reports`) is now the only UI for reports. The
standalone print pages (`/reports/batch-print`, `/reports/inspection-record`)
were removed from routing, sidebar, and inbound links; their view components
(`src/views/BatchReportPrintPage.tsx`, `InspectionRecordPrintPage.tsx`) and
`src/domain/batch-report.ts` remain in the tree unrouted as an internal stash
for later review. Both the batch report and the movement-hold-time report now
embed `excursionRows` — the VR-17-style UNLOAD->next-LOAD pairing per tray
(vial counts, actors, remarks; open rows flagged) computed server-side by the
existing `summarizeColdRoomExcursions`. XLSX export is a data-table-only
download of the active preview section, generated client-side by a minimal
OOXML writer (`src/services/xlsx.ts`) zipped with `fflate`; PDF export keeps
using jsPDF (`exportReportToPdf`). Every export, including XLSX, is recorded
via `REPORT_PRINTED` (`format: "XLSX"` added to the audit enum values).
`/reports?binder=<id>` deep-links into the hub and auto-runs the batch
report, replacing the old print-page `?binder=` links.

**Alternatives:** exceljs/SheetJS for XLSX (rejected — ~1 MB dependency for a
single header+rows sheet; the hand-rolled writer is ~150 lines and unit
tested); keeping the print pages routed (rejected — client asked for a single
report surface); the formatted VR-17 paper form as XLSX (deferred — client
chose data-table-only for now).

**Trade-offs:** excursion pairing in `movement-hold-time` resolves tray numbers
with one extra bounded query over the event cap; rows carry userIds (not
names) consistent with the event payload. The stash views still compile but
are unreachable; `InspectionRecordPrintPage`'s internal link to
`/reports/batch-print` is dead but harmless while unrouted.

**What would change it:** if the client wants the paper-formatted VR-17 XLSX,
the stash view plus this writer are the starting point; if excursion *time*
durations must stay hidden per the earlier Hyderabad scope decision, the
`durationMs`/`open` fields on `excursionRows` are the only timing data exposed
and can be dropped without touching the pairing logic.

## VR-17 column layout for excursion rows; CSV export removed (2026-12-29)

**Choice:** `excursionRows` in the movement-hold-time and batch reports now
follow the VR-17-CF-00 paper form column order: cold-room out/in codes
(resolved from Location), unload time/by, vials in tray, corridor-stage exit
time/by (last `STAGE_EXIT` of a `CORRIDOR`-kind stage inside the excursion
window, passed via `summarizeColdRoomExcursions` options), inspected vials
after inspection (= inspected returned + dilution taken, since dilution vials
leave the tray), dilution/inspected/uninspected returns, return time/by
(= transferred by/when), `holdTimeMs` (= load − unload), open flag, remarks.
PDF and XLSX exports use the same columns automatically; the hub's PDF export
was switched from the 8-column preview cap to the full export column set.
The CSV export button and helpers were removed from the hub (the
`REPORT_PRINTED` audit format still accepts CSV for compatibility).

**Alternatives:** keeping raw domain field names in exports (rejected —
camelCase internals are not the regulatory column layout); resolving actor
names server-side (deferred — rows carry userIds consistent with the events
section).

**What would change it:** if QA needs signatory names instead of userIds, add
an AppUser lookup in `formatExcursionRowsForReport`; if corridor semantics
change (e.g. corridor becomes a location), the corridor-exit lookup keys off
stage kind and would need remapping.

## 2026-12-31 — App-wide toast feedback (Hyderabad)

**Choice:** Mount the existing ToastProvider in the root layout, outside the
session gate, so public auth pages, protected pages, dialogs, and route errors
share one notification surface. Action errors/successes and validation feedback
use this toast instead of inline banners. Error state needed by retry/empty-state
logic is retained with `useToastFeedback`; its setter emits on every attempt,
including repeated identical failures. Prop-derived feedback uses `ToastFeedback`.
Existing API-provided messages are preserved; no database/schema changes.

Native required/type/range validation still blocks submission. A capture listener
presents the browser's validation message in a toast and focuses the first invalid
field. Toasts deduplicate identical messages, refresh their expiry, appear above
dialogs, expose alert/status semantics, and clean up timers. Durable record data,
loading indicators, field instructions, confirmation controls, and audit results
remain in the page. A route error boundary provides a generic toast and retry.

**Alternatives/trade-off:** Replacing every feedback setter with a bare toast
would discard state used by existing page logic. Fetch interception would also
notify background requests and duplicate caller-specific feedback. Notifications
therefore stay at the UI/session boundary. Toasts expire after the existing
4-second success/info or 6-second error/warning interval; retrying repeats feedback.

**Validation (Windows dev laptop):** `npx tsc --noEmit --incremental false` passed;
`npm run test:unit` passed (6 files, 16 tests). The regression script
`tests/toast-feedback.browser.js` passed against a temporary Next dev server on
port 3101: native validation and focus, API/database error display, duplicate
suppression, repeated attempts, dismiss/expiry, network errors, success, route
navigation, and mobile viewport fit. API responses were mocked; no database writes
or actual database outage was tested. The test browser removes CSP on its document
responses because the production CSP blocks the dev bundler; app CSP is unchanged.

**What would change it:** A requirement for persistent notification history or
long-lived actionable notices would need a notification inbox or explicit sticky
toast lifecycle. This change applies only to the Hyderabad checkout.
