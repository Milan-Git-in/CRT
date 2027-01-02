import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonObject } from "../../../../lib/auth/admin-api";
import {
  CSRF_COOKIE,
  csrfIsValid,
  getAuthConfig,
  hasSameOrigin,
} from "../../../../lib/auth/config";
import { requireSession } from "../../../../lib/auth/require-session";
import { PHONE_VERIFY_TTL_MS, issueAuthToken } from "../../../../lib/auth/tokens";
import { esc, renderSystemEmail, sendSystemEmail } from "../../../../lib/email";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PHONE_RE = /^[+()\-.\s\d]{5,50}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  const user = await prisma.appUser.findUnique({
    where: { id: auth.session.user.id },
    select: {
      userId: true,
      fullName: true,
      email: true,
      emailVerifiedAt: true,
      phone: true,
      phoneVerifiedAt: true,
      onboardingCompletedAt: true,
      lastLoginAt: true,
      passwordChangedAt: true,
      department: { select: { id: true, code: true, name: true } },
      groupMemberships: {
        where: { group: { active: true } },
        select: { group: { select: { name: true, role: true } } },
      },
    },
  });
  if (!user) return errorResponse(404, "NOT_FOUND", "User not found.");
  return NextResponse.json({ ok: true, data: user }, {
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * PATCH { email } — sets a new unverified email and sends a verification
 * link to it. PATCH { phone } — stores a pending phone in a PHONE_VERIFY
 * token and emails a confirm link to the user's verified Gmail.
 * PATCH { clearPhone: true } — emails a confirmation link before removal.
 */
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const config = getAuthConfig();
  if (!hasSameOrigin(request, config)) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  if (!csrfIsValid(
    request.cookies.get(CSRF_COOKIE)?.value,
    request.headers.get("x-csrf-token"),
  )) {
    return errorResponse(403, "CSRF_REJECTED", "A valid CSRF token is required.");
  }
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const user = await prisma.appUser.findUnique({
    where: { id: auth.session.user.id },
    select: { id: true, userId: true, fullName: true, email: true, emailVerifiedAt: true, phone: true },
  });
  if (!user) return errorResponse(404, "NOT_FOUND", "User not found.");

  if (body.clearPhone === true) {
    if (!user.phone) return errorResponse(409, "NO_PHONE", "There is no linked phone number to remove.");
    if (!user.email || !user.emailVerifiedAt) {
      return errorResponse(409, "EMAIL_NOT_VERIFIED", "Verify your work email before removing a phone number.");
    }
    const token = await issueAuthToken(prisma, {
      userId: user.userId,
      purpose: "PHONE_REMOVE",
      ttlMs: PHONE_VERIFY_TTL_MS,
      context: { phone: user.phone },
    });
    const link = `${config.appOrigin}/verify-phone?token=${token}`;
    const name = esc(user.fullName);
    const uid = esc(user.userId);
    const phoneEsc = esc(user.phone);
    await sendSystemEmail({
      to: user.email,
      subject: "Confirm phone number removal — Product Tracking System",
      text: `Hello ${user.fullName},\n\nConfirm removal of phone number ${user.phone} from your Product Tracking System account (${user.userId}) by opening this link and clicking Remove phone number:\n\n${link}\n\nThe link expires in 24 hours. If you did not request this, ignore this email.`,
      html: renderSystemEmail({
        preheader: `Confirm removal of phone ${phoneEsc} from your PTS account`,
        heading: "Confirm phone number removal",
        bodyHtml: `<p>Hello ${name},</p><p>Remove phone number <b>${phoneEsc}</b> from your Product Tracking System account (<b>${uid}</b>). This link expires in 24 hours.</p>`,
        ctaLabel: "Remove phone number",
        ctaUrl: link,
        footnote: "If you did not request this change, ignore this email. Your phone number will stay linked.",
      }),
    });
    return NextResponse.json({ ok: true, data: { removalPending: true } }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (typeof body.email === "string") {
    const email = body.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 255) {
      return errorResponse(400, "VALIDATION_ERROR", "A valid email address is required.");
    }
    const taken = await prisma.appUser.findFirst({
      where: { email, id: { not: user.id } },
      select: { id: true },
    });
    if (taken) {
      return errorResponse(409, "EMAIL_TAKEN", "This email address is already in use.");
    }
    await prisma.appUser.update({
      where: { id: user.id },
      data: { email, emailVerifiedAt: null },
    });
    const token = await issueAuthToken(prisma, {
      userId: user.userId,
      purpose: "EMAIL_VERIFY",
      ttlMs: PHONE_VERIFY_TTL_MS,
      context: { source: "profile" },
    });
    const link = `${getAuthConfig().appOrigin}/verify-email?token=${token}`;
    const name = esc(user.fullName);
    const uid = esc(user.userId);
    await sendSystemEmail({
      to: email,
      subject: "Verify your new work email — Product Tracking System",
      text: `Hello ${user.fullName},\n\nConfirm this new email address for your Product Tracking System account (${user.userId}) by opening this link and clicking Verify:\n\n${link}\n\nThe link expires in 24 hours.`,
      html: renderSystemEmail({
        preheader: `Confirm ${email} for your PTS account`,
        heading: "Verify your work email",
        bodyHtml: `<p>Hello ${name},</p><p>Confirm this email address for your Product Tracking System account (<b>${uid}</b>). The link expires in 24 hours.</p>`,
        ctaLabel: "Verify email",
        ctaUrl: link,
        footnote: "If you did not request this change, you can ignore this email — the address will not be activated.",
      }),
    });
    return NextResponse.json({ ok: true, data: { email, verificationSent: true } }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (typeof body.phone === "string") {
    const phone = body.phone.trim();
    if (!PHONE_RE.test(phone)) {
      return errorResponse(400, "VALIDATION_ERROR", "Enter a valid phone number.");
    }
    if (!user.email || !user.emailVerifiedAt) {
      return errorResponse(409, "EMAIL_NOT_VERIFIED", "Verify your work email before binding a phone number.");
    }
    const token = await issueAuthToken(prisma, {
      userId: user.userId,
      purpose: "PHONE_VERIFY",
      ttlMs: PHONE_VERIFY_TTL_MS,
      context: { phone },
    });
    const link = `${getAuthConfig().appOrigin}/verify-phone?token=${token}`;
    const name = esc(user.fullName);
    const uid = esc(user.userId);
    const phoneEsc = esc(phone);
    await sendSystemEmail({
      to: user.email,
      subject: "Confirm phone number — Product Tracking System",
      text: `Hello ${user.fullName},\n\nA phone number (${phone}) was submitted for your Product Tracking System account (${user.userId}). Open this link and click Verify to confirm it:\n\n${link}\n\nThe link expires in 24 hours. If you did not request this, ignore this email.`,
      html: renderSystemEmail({
        preheader: `Confirm phone ${phone} for your PTS account`,
        heading: "Confirm your phone number",
        bodyHtml: `<p>Hello ${name},</p><p>The phone number <b>${phoneEsc}</b> was submitted for your Product Tracking System account (<b>${uid}</b>). Confirm it to bind it to your profile.</p><p style="margin-top:12px;color:#64748b;">The link expires in 24 hours.</p>`,
        ctaLabel: "Confirm phone number",
        ctaUrl: link,
        footnote: "If you did not request this, ignore this email — the number will not be linked to your account.",
      }),
    });
    return NextResponse.json({ ok: true, data: { phonePending: phone, verificationSent: true } }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  return errorResponse(400, "VALIDATION_ERROR", "Provide email, phone, or clearPhone.");
}
