import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonObject } from "../../../../../lib/auth/admin-api";
import { PASSWORD_RESET_TTL_MS, issueAuthToken } from "../../../../../lib/auth/tokens";
import { esc, renderSystemEmail, sendSystemEmail } from "../../../../../lib/email";
import { prisma } from "../../../../../lib/prisma";
import { getAuthConfig, hasSameOrigin } from "../../../../../lib/auth/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RESET_WINDOW_MS = 60 * 60 * 1000;
const RESET_MAX_PER_WINDOW = 3;

/**
 * Always returns ok — never reveals whether the userId exists.
 * The reset link is only sent when the account is ACTIVE and has a
 * verified email address on file.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!hasSameOrigin(request, getAuthConfig())) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  const parsed = await readJsonObject(request, 8192);
  if (!parsed.ok) return parsed.response;
  const userId = typeof parsed.body.userId === "string" ? parsed.body.userId.trim() : "";
  if (!userId || userId.length > 255) {
    return errorResponse(400, "VALIDATION_ERROR", "User ID is required.");
  }

  const user = await prisma.appUser.findUnique({
    where: { userIdCanonical: userId.toLowerCase() },
    select: { id: true, userId: true, fullName: true, status: true, email: true, emailVerifiedAt: true },
  });

  if (user && user.status === "ACTIVE" && user.email && user.emailVerifiedAt) {
    const recent = await prisma.authToken.count({
      where: {
        userId: user.userId,
        purpose: "PASSWORD_RESET",
        createdAt: { gt: new Date(Date.now() - RESET_WINDOW_MS) },
      },
    });
    if (recent < RESET_MAX_PER_WINDOW) {
      const token = await issueAuthToken(prisma, {
        userId: user.userId,
        purpose: "PASSWORD_RESET",
        ttlMs: PASSWORD_RESET_TTL_MS,
      });
      const link = `${getAuthConfig().appOrigin}/reset-password?token=${token}`;
      await sendSystemEmail({
        to: user.email,
        subject: "Password reset — Product Tracking System",
        text: `Hello ${user.fullName},\n\nA password reset was requested for your Product Tracking System account (${user.userId}). Open this link and click the button to choose a new password:\n\n${link}\n\nThe link expires in 30 minutes and can be used once. If you did not request this, ignore this email — your password is unchanged.`,
        html: renderSystemEmail({
          preheader: "Reset your Product Tracking System password",
          heading: "Reset your password",
          bodyHtml: `<p>Hello ${esc(user.fullName)},</p><p>A password reset was requested for your Product Tracking System account (<b>${esc(user.userId)}</b>). Choose a new password using the button below.</p><p style="margin-top:12px;color:#64748b;">For security, all existing sessions will be signed out.</p>`,
          ctaLabel: "Choose a new password",
          ctaUrl: link,
          footnote: "This link expires in 30 minutes and can be used once. If you did not request this, ignore this email — your password is unchanged.",
        }),
      });
    }
  }

  return NextResponse.json({ ok: true, data: { accepted: true } }, {
    headers: { "Cache-Control": "no-store" },
  });
}
