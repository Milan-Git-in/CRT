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

function pendingPhone(context: unknown): string | null {
  if (typeof context !== "object" || context === null) return null;
  const phone = (context as Record<string, unknown>).phone;
  return typeof phone === "string" && phone.length <= 50 ? phone : null;
}

/** GET — shows which phone + userId the token would bind. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!TOKEN_RE.test(token)) return invalidToken();
  const peeked = await peekAuthToken(prisma, token, "PHONE_VERIFY")
    ?? await peekAuthToken(prisma, token, "PHONE_REMOVE");
  if (!peeked) return invalidToken();
  if (peeked.purpose === "PHONE_REMOVE") {
    return NextResponse.json(
      { ok: true, data: { userId: peeked.userId, phone: pendingPhone(peeked.context), action: "REMOVE" } },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const phone = pendingPhone(peeked.context);
  if (!phone) return invalidToken();
  return NextResponse.json(
    { ok: true, data: { userId: peeked.userId, phone } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** POST — confirms the pending phone onto the account. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!hasSameOrigin(request, getAuthConfig())) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  const parsed = await readJsonObject(request, 4096);
  if (!parsed.ok) return parsed.response;
  const token = typeof parsed.body.token === "string" ? parsed.body.token : "";
  if (!TOKEN_RE.test(token)) return invalidToken();

  const peeked = await peekAuthToken(prisma, token, "PHONE_VERIFY")
    ?? await peekAuthToken(prisma, token, "PHONE_REMOVE");
  if (!peeked) return invalidToken();
  const purpose = peeked.purpose;
  const phone = pendingPhone(peeked.context);
  if (!phone) return invalidToken();

  const consumed = await consumeAuthToken(prisma, token, purpose);
  if (!consumed) return invalidToken();

  const user = await prisma.appUser.findUnique({
    where: { userId: peeked.userId },
    select: { id: true, phone: true },
  });
  if (!user) return invalidToken();

  if (purpose === "PHONE_REMOVE") {
    if (user.phone !== phone) return invalidToken();
    await prisma.appUser.update({ where: { id: user.id }, data: { phone: null, phoneVerifiedAt: null } });
    return NextResponse.json({ ok: true, data: { removed: true } }, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  await prisma.appUser.update({ where: { id: user.id }, data: { phone, phoneVerifiedAt: new Date() } });
  return NextResponse.json({ ok: true, data: { verified: true, phone } }, {
    headers: { "Cache-Control": "no-store" },
  });
}
