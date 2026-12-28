import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonObject } from "../../../../../lib/auth/admin-api";
import {
  CSRF_COOKIE,
  csrfIsValid,
  getAuthConfig,
  hasSameOrigin,
} from "../../../../../lib/auth/config";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  EMAIL_VERIFY_TTL_MS,
  issueAuthToken,
} from "../../../../../lib/auth/tokens";
import { esc, renderSystemEmail, sendSystemEmail } from "../../../../../lib/email";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest): Promise<NextResponse> {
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
  const email = typeof parsed.body.email === "string" ? parsed.body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 255) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid work email address is required.");
  }

  const user = await prisma.appUser.findUnique({
    where: { id: auth.session.user.id },
    select: { id: true, userId: true, fullName: true, email: true },
  });
  if (!user) {
    return errorResponse(401, "UNAUTHENTICATED", "An active session is required.");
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
    ttlMs: EMAIL_VERIFY_TTL_MS,
  });
  const link = `${getAuthConfig().appOrigin}/verify-email?token=${token}`;
  await sendSystemEmail({
    to: email,
    subject: "Verify your work email — Product Tracking System",
    text: `Hello ${user.fullName},\n\nConfirm this email address for your Product Tracking System account (${user.userId}) by opening this link and clicking Verify:\n\n${link}\n\nThe link expires in 24 hours. If you did not request this, ignore this email.`,
    html: renderSystemEmail({
      preheader: `Confirm ${email} to activate your PTS account`,
      heading: "Verify your work email",
      bodyHtml: `<p>Hello ${esc(user.fullName)},</p><p>Confirm this email address for your Product Tracking System account (<b>${esc(user.userId)}</b>). The link expires in 24 hours.</p>`,
      ctaLabel: "Verify email",
      ctaUrl: link,
      footnote: "If you did not request this, ignore this email — the address will not be activated.",
    }),
  });

  return NextResponse.json({ ok: true, data: { email, verificationSent: true } }, {
    headers: { "Cache-Control": "no-store" },
  });
}
