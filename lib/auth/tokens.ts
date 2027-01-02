import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AuthTokenPurpose, Prisma } from "@prisma/client";
import { prisma } from "../prisma";

const TOKEN_BYTES = 32;
export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
export const PHONE_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

type Db = Prisma.TransactionClient | typeof prisma;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Issues a single-use auth token. Only the SHA-256 hash is stored; the raw
 * token is returned once for embedding in the emailed link. Any previous
 * unused tokens for the same user+purpose are invalidated first.
 */
export async function issueAuthToken(
  db: Db,
  input: {
    userId: string;
    purpose: AuthTokenPurpose;
    ttlMs: number;
    context?: Prisma.InputJsonValue;
  },
): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  await db.authToken.updateMany({
    where: { userId: input.userId, purpose: input.purpose, usedAt: null },
    data: { usedAt: new Date() },
  });
  await db.authToken.create({
    data: {
      id: `tok-${randomUUID()}`,
      userId: input.userId,
      purpose: input.purpose,
      tokenHash: hashToken(token),
      context: input.context ?? undefined,
      expiresAt: new Date(Date.now() + input.ttlMs),
    },
  });
  return token;
}

export type PeekedAuthToken = {
  userId: string;
  purpose: AuthTokenPurpose;
  context: Prisma.JsonValue | null;
};

/** Reads a token without consuming it (for rendering the confirm page). */
export async function peekAuthToken(
  db: Db,
  token: string,
  purpose: AuthTokenPurpose,
): Promise<PeekedAuthToken | null> {
  const row = await db.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { userId: true, purpose: true, context: true, usedAt: true, expiresAt: true },
  });
  if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt <= new Date()) {
    return null;
  }
  return { userId: row.userId, purpose: row.purpose, context: row.context };
}

/** Atomically marks a token used. Returns false when already used/expired. */
export async function consumeAuthToken(
  db: Db,
  token: string,
  purpose: AuthTokenPurpose,
): Promise<PeekedAuthToken | null> {
  const peeked = await peekAuthToken(db, token, purpose);
  if (!peeked) return null;
  const updated = await db.authToken.updateMany({
    where: { tokenHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  return updated.count === 1 ? peeked : null;
}
