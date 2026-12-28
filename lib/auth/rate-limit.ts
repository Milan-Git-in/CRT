// In-process token-bucket rate limiter for authenticated mutations.
//
// Scope notes:
// - Keyed by userId, not IP: corporate NAT would otherwise throttle whole
//   offices, and per-user limits match how the app is actually used.
// - Per replica: with N replicas the effective ceiling is N x limit. That is
//   acceptable for abuse-throttling (the goal is stopping runaway clients,
//   not enforcing an exact quota). A shared Redis limiter is the documented
//   upgrade path once replica counts grow (see docs/DECISIONS.md).
// - Fail-open by design: a limiter bug must never block legitimate work.

const WINDOW_MS = 60_000;
const MAX_MUTATIONS_PER_MINUTE = 60;
const MAX_KEYS = 50_000;

type Bucket = { tokens: number; resetAt: number };
const buckets = new Map<string, Bucket>();

function prune(now: number): void {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/**
 * Returns true when the request is allowed, false when the caller is over
 * the per-minute mutation budget. Fixed-window counter: `limit` mutations
 * per `WINDOW_MS` per key, counter resets at window boundary.
 */
export function allowMutation(key: string, limit = MAX_MUTATIONS_PER_MINUTE): boolean {
  const now = Date.now();
  prune(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { tokens: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (bucket.tokens >= limit) return false;
  bucket.tokens += 1;
  return true;
}

export const MUTATION_RATE_LIMIT = MAX_MUTATIONS_PER_MINUTE;
