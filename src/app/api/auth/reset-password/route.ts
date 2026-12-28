import { randomUUID } from "node:crypto";
import { AppUserStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonObject } from "../../../../../lib/auth/admin-api";
import { hashPasswordArgon2id } from "../../../../../lib/auth/password";
import { passwordPolicyError } from "../../../../../lib/auth/password-policy";
import { revokeUserSessions } from "../../../../../lib/auth/session";
import { consumeAuthToken, peekAuthToken } from "../../../../../lib/auth/tokens";
import { getAuthConfig, hasSameOrigin } from "../../../../../lib/auth/config";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;

function invalidToken() {
  return errorResponse(400, "INVALID_TOKEN", "This reset link is invalid or has expired.");
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!TOKEN_RE.test(token)) return invalidToken();
  const peeked = await peekAuthToken(prisma, token, "PASSWORD_RESET");
  if (!peeked) return invalidToken();
  return NextResponse.json(
    { ok: true, data: { userId: peeked.userId } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!hasSameOrigin(request, getAuthConfig())) {
    return errorResponse(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
  const parsed = await readJsonObject(request, 8192);
  if (!parsed.ok) return parsed.response;
  const token = typeof parsed.body.token === "string" ? parsed.body.token : "";
  const newPassword = typeof parsed.body.newPassword === "string" ? parsed.body.newPassword : "";
  if (!TOKEN_RE.test(token)) return invalidToken();
  const policyError = passwordPolicyError(newPassword);
  if (policyError) {
    return errorResponse(400, "PASSWORD_POLICY", policyError);
  }

  const peeked = await consumeAuthToken(prisma, token, "PASSWORD_RESET");
  if (!peeked) return invalidToken();

  const user = await prisma.appUser.findUnique({
    where: { userId: peeked.userId },
    select: { id: true, status: true, passwordHash: true },
  });
  if (!user || user.status !== AppUserStatus.ACTIVE) return invalidToken();

  const passwordHash = await hashPasswordArgon2id(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.appUser.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        passwordChangedAt: new Date(),
        failedAttempts: 0,
        lockedUntil: null,
        version: { increment: 1 },
      },
    });
    await tx.userPasswordHistory.create({
      data: { id: randomUUID(), userId: user.id, passwordHash },
    });
    await revokeUserSessions(tx, user.id);
  });

  return NextResponse.json({ ok: true, data: { reset: true } }, {
    headers: { "Cache-Control": "no-store" },
  });
}
