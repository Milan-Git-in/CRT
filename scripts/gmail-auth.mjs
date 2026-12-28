#!/usr/bin/env node
/**
 * One-off Gmail OAuth2 helper: obtains a refresh token for the mailbox that
 * will send transactional email (verification / password-reset links).
 *
 * Usage:
 *   1. Put GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env (already done).
 *   2. If your OAuth client is type "Web application", add this redirect URI
 *      in Google Cloud Console -> Credentials -> your client:
 *        http://localhost:4599/oauth2callback
 *      ("Desktop app" clients accept localhost redirects without registering.)
 *   3. Run:  node scripts/gmail-auth.mjs
 *   4. Sign in with the SENDING Gmail account and approve the gmail.send scope.
 *   5. Copy the printed refresh token into .env as GMAIL_REFRESH_TOKEN,
 *      set EMAIL_FROM, then recreate the app containers (see docs/EMAIL.md).
 */
import { createServer } from "node:http";
import { exec } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4599;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;
// Gmail's SMTP endpoint (smtp.gmail.com XOAUTH2) does NOT accept the
// granular gmail.send scope — it requires the full mail scope.
const SCOPES = "https://mail.google.com/";

function envValue(key) {
  try {
    const env = readFileSync(join(ROOT, ".env"), "utf8");
    const line = env.split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim().replace(/^"|"$/g, "") : "";
  } catch {
    return "";
  }
}

const clientId = envValue("GMAIL_CLIENT_ID");
const clientSecret = envValue("GMAIL_CLIENT_SECRET");
if (!clientId || !clientSecret) {
  console.error("GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET missing from .env");
  process.exit(1);
}

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", clientId);
authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPES);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent"); // force refresh_token issuance

const server = createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT_URI);
  if (url.pathname !== "/oauth2callback") {
    res.writeHead(404).end("not found");
    return;
  }
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error) {
    res.writeHead(200, { "Content-Type": "text/html" }).end(`<h3>Auth failed: ${error}</h3>`);
    console.error(`\nGoogle returned error: ${error}`);
    server.close(() => process.exit(1));
    return;
  }
  if (!code) {
    res.writeHead(400).end("missing code");
    return;
  }
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.refresh_token) {
      res.writeHead(200, { "Content-Type": "text/html" }).end(
        "<h3>Token exchange failed</h3><pre>" + JSON.stringify(tokens, null, 2) + "</pre>",
      );
      console.error("\nToken exchange failed:", JSON.stringify(tokens));
      server.close(() => process.exit(1));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" }).end(
      "<h3>Done — you can close this tab.</h3><p>Refresh token printed in the terminal.</p>",
    );
    console.log("\n==============================================");
    console.log("REFRESH TOKEN (paste into .env as GMAIL_REFRESH_TOKEN):");
    console.log(tokens.refresh_token);
    console.log("==============================================\n");
    server.close(() => process.exit(0));
  } catch (err) {
    console.error("Token exchange error:", err);
    server.close(() => process.exit(1));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Listening on ${REDIRECT_URI}`);
  console.log("Opening browser for Google consent…\n");
  console.log("If the browser does not open, visit:\n" + authUrl.toString() + "\n");
  const cmd =
    process.platform === "win32" ? `start "" "${authUrl}"` : process.platform === "darwin" ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
  exec(cmd);
});
