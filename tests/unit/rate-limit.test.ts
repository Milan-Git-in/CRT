import { describe, expect, it } from "vitest";
import { allowMutation, MUTATION_RATE_LIMIT } from "../../lib/auth/rate-limit";

describe("mutation rate limiter", () => {
  it("allows up to the per-minute budget then rejects", () => {
    const key = `test:${Math.random()}`;
    for (let i = 0; i < MUTATION_RATE_LIMIT; i++) {
      expect(allowMutation(key)).toBe(true);
    }
    expect(allowMutation(key)).toBe(false);
    expect(allowMutation(key)).toBe(false);
  });

  it("tracks keys independently", () => {
    const a = `test-a:${Math.random()}`;
    const b = `test-b:${Math.random()}`;
    for (let i = 0; i < MUTATION_RATE_LIMIT; i++) allowMutation(a);
    expect(allowMutation(a)).toBe(false);
    expect(allowMutation(b)).toBe(true);
  });
});
