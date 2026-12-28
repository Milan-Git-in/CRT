import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

export type OutboundEmail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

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
