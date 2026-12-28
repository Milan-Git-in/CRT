import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

export type OutboundEmail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Branded HTML shell for transactional mail (verification / reset / phone
 * confirm). Table-based + inline styles for email-client compatibility.
 * `bodyHtml` must be pre-escaped markup (use esc() for user data).
 */
export function renderSystemEmail(parts: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  footnote?: string;
}): string {
  const footnote = parts.footnote
    ? `<tr><td style="padding:0 32px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#64748b;">${parts.footnote}</td></tr>`
    : "";
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(parts.heading)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(parts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
  <tr><td style="padding:0 8px 16px;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="width:34px;height:34px;background-color:#0f3d63;border-radius:8px;text-align:center;vertical-align:middle;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;color:#ffffff;letter-spacing:0.5px;">PTS</td>
      <td style="padding-left:10px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:#0f172a;">Product Tracking System</td>
    </tr></table>
    <div style="margin-top:6px;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#64748b;letter-spacing:0.08em;text-transform:uppercase;">Biopharma &middot; Electronic Batch Record</div>
  </td></tr>
  <tr><td style="background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="height:4px;background:linear-gradient(90deg,#0f3d63,#0891b2);font-size:0;line-height:0;">&nbsp;</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="padding:28px 32px 8px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;color:#0f172a;">${esc(parts.heading)}</td></tr>
      <tr><td style="padding:0 32px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#334155;">${parts.bodyHtml}</td></tr>
      <tr><td style="padding:24px 32px 8px;">
        <a href="${esc(parts.ctaUrl)}" style="display:inline-block;background-color:#0f3d63;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;padding:12px 28px;border-radius:8px;">${esc(parts.ctaLabel)}</a>
      </td></tr>
      <tr><td style="padding:8px 32px 28px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#64748b;word-break:break-all;">
        Button not working? Paste this link into your browser:<br>
        <a href="${esc(parts.ctaUrl)}" style="color:#0369a1;">${esc(parts.ctaUrl)}</a>
      </td></tr>
      ${footnote}
    </table>
  </td></tr>
  <tr><td style="padding:20px 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:#94a3b8;text-align:center;">
    Product Tracking System &middot; GMP-compliant electronic batch records &middot; This is an automated message, please do not reply.
  </td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

export type EmailConfig =
  | { mode: "smtp"; transporter: Transporter; from: string }
  | { mode: "gmail-oauth"; transporter: Transporter; from: string }
  | { mode: "dev-log" };

let cached: { key: string; config: EmailConfig } | null = null;

function buildConfig(env: NodeJS.ProcessEnv): EmailConfig {
  const from = env.EMAIL_FROM || env.SMTP_FROM || "";

  if (env.SMTP_HOST) {
    const port = Number(env.SMTP_PORT || "587");
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: env.SMTP_SECURE === "1" || port === 465,
      auth:
        env.SMTP_USER || env.SMTP_PASS
          ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
          : undefined,
      tls: { rejectUnauthorized: env.SMTP_TLS_REJECT_UNAUTHORIZED !== "0" },
    });
    return { mode: "smtp", transporter, from: from || env.SMTP_USER || "" };
  }

  if (env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN) {
    // XOAUTH2 requires the bare mailbox address — strip any "Name <addr>" wrapper.
    const mailbox = from.match(/<([^>]+)>/)?.[1] ?? from;
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        type: "OAuth2",
        user: mailbox,
        clientId: env.GMAIL_CLIENT_ID,
        clientSecret: env.GMAIL_CLIENT_SECRET,
        refreshToken: env.GMAIL_REFRESH_TOKEN,
      },
    });
    return { mode: "gmail-oauth", transporter, from };
  }

  return { mode: "dev-log" };
}

export function getEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const key = [
    env.SMTP_HOST,
    env.SMTP_PORT,
    env.SMTP_USER,
    env.SMTP_PASS,
    env.GMAIL_CLIENT_ID,
    env.EMAIL_FROM,
  ].join("|");
  if (!cached || cached.key !== key) {
    cached = { key, config: buildConfig(env) };
  }
  return cached.config;
}

export function emailTransportMode(): EmailConfig["mode"] {
  return getEmailConfig().mode;
}

/**
 * Sends a transactional email. When no SMTP/OAuth transport is configured
 * the message is written to the container log instead (dev fallback) so the
 * verification flows remain exercisable before mail credentials exist.
 * See docs/EMAIL.md for production SMTP setup.
 */
export async function sendSystemEmail(message: OutboundEmail): Promise<{ delivered: boolean; mode: EmailConfig["mode"] }> {
  const config = getEmailConfig();
  if (config.mode === "dev-log") {
    console.log(
      `[email:dev] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`,
    );
    return { delivered: false, mode: config.mode };
  }
  await config.transporter.sendMail({
    from: config.from || undefined,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  return { delivered: true, mode: config.mode };
}
