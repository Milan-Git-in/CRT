# Transactional email — setup and SMTP porting guide

The app sends verification/reset email through `lib/email.ts`
(`sendSystemEmail`). Transport is chosen at runtime from environment
variables — no code change is needed to switch providers.

## Modes (priority order)

1. **`SMTP_HOST` set → SMTP relay** (production path)
2. **`GMAIL_CLIENT_ID` + `GMAIL_CLIENT_SECRET` + `GMAIL_REFRESH_TOKEN` set → Gmail OAuth2**
3. **Neither → `dev-log` mode**: the full email (including verify links) is
   written to the app container log (`docker logs cold-room-tracker-app-1`).
   Flows remain fully testable; nothing is actually delivered.

## Production SMTP (client relay)

Set in `.env` (never commit real credentials):

```dotenv
EMAIL_FROM="PTS System <noreply@client-domain.com>"
SMTP_HOST=smtp.client-domain.com
SMTP_PORT=587
SMTP_SECURE=0          # 1 for implicit TLS (port 465); 0 = STARTTLS
SMTP_USER=svc-pts
SMTP_PASS=<secret>
# SMTP_TLS_REJECT_UNAUTHORIZED=0   # only for self-signed internal certs
```

Restart the app containers. `sendSystemEmail` throws on delivery failure —
callers currently let that propagate as a 500; if the client's relay is
flaky, wrap sends in try/catch and queue retries (not yet implemented).

## Gmail OAuth2 (interim, until client SMTP exists)

1. Google Cloud Console → OAuth consent screen + credentials (OAuth client ID, type "Web application" or "Desktop").
2. Generate a **refresh token** for the sending mailbox (scope `gmail.send`) — e.g. via the OAuth playground or a one-off script.
3. Set:

```dotenv
EMAIL_FROM="you@gmail.com"
GMAIL_CLIENT_ID=...
GMAIL_CLIENT_SECRET=...
GMAIL_REFRESH_TOKEN=...
```

 nodemailer refreshes access tokens automatically. Gmail caps ~500 sends/day
for consumer accounts — fine for onboarding volumes, not for bulk mail.

## What is emailed

| Flow | Trigger | Link target |
| --- | --- | --- |
| Email verify (onboarding/profile) | `POST /api/onboarding/email`, `PATCH /api/profile` | `/verify-email?token=` |
| Phone confirm | `PATCH /api/profile {phone}` | `/verify-phone?token=` (sent to verified Gmail) |
| Password reset | `POST /api/auth/forgot-password` | `/reset-password?token=` |

All tokens are single-use SHA-256-hashed rows in `AuthToken` (see
`lib/auth/tokens.ts`): EMAIL_VERIFY 24 h, PHONE_VERIFY 24 h,
PASSWORD_RESET 30 min. GET on the verify pages only *peeks* — the POST
consumes, so mail-scanner prefetch cannot burn a token.

## Porting checklist (when client SMTP details arrive)

1. Fill `SMTP_*`/`EMAIL_FROM` in `.env` on each environment.
2. Delete the `GMAIL_*` vars if both are set (SMTP wins anyway).
3. Verify a real send: trigger forgot-password for a seeded user whose
   `email` is set, or `PATCH /api/profile` on a test account.
4. Update `docs/RUNBOOK.md` mail section and remove the dev-log caveat.
