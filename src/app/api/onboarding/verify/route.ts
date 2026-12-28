import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonObject } from "../../../../../lib/auth/admin-api";
import { consumeAuthToken, peekAuthToken } from "../../../../../lib/auth/tokens";
import { getAuthConfig, hasSameOrigin } from "../../../../../lib/auth/config";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;

function invalidToken() {
  return errorResponse(400, "INVALID_TOKEN", "This verification link is invalid or has expired.");
}

/** GET — page loads token info so the user must click a button to confirm. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!TOKEN_RE.test(token)) return invalidToken();
  const peeked = await peekAuthToken(prisma, token, "EMAIL_VERIFY");
  if (!peeked) return invalidToken();
  const user = await prisma.appUser.findUnique({
    where: { userId: peeked.userId },
    select: { email: true, fullName: true },
  });
  return NextResponse.json(
    { ok: true, data: { email: user?.email ?? null, fullName: user?.fullName ?? null } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** POST — actually consumes the token and marks the email verified. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!hasSameOrigin(request, getAuthConfig())) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  const parsed = await readJsonObject(request, 4096);
  if (!parsed.ok) return parsed.response;
  const token = typeof parsed.body.token === "string" ? parsed.body.token : "";
  if (!TOKEN_RE.test(token)) return invalidToken();

  const peeked = await consumeAuthToken(prisma, token, "EMAIL_VERIFY");
  if (!peeked) return invalidToken();

  const user = await prisma.appUser.findUnique({
    where: { userId: peeked.userId },
    select: { id: true, email: true, onboardingCompletedAt: true },
  });
  if (!user || !user.email) return invalidToken();

  await prisma.appUser.update({
    where: { id: user.id },
    data: {
      emailVerifiedAt: new Date(),
      onboardingCompletedAt: user.onboardingCompletedAt ?? new Date(),
    },
  });
  return NextResponse.json({ ok: true, data: { verified: true } }, {
    headers: { "Cache-Control": "no-store" },
  });
}
