import { describe, expect, it } from "vitest";
import { clientIpFrom, createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
  it("allows the limit and refuses beyond it, per key", () => {
    const limited = createRateLimiter({ limit: 3, windowMs: 1000 });
    expect([1, 2, 3, 4].map(() => limited("a", 0))).toEqual([false, false, false, true]);
    expect(limited("b", 0)).toBe(false);
  });
  it("starts a new window after the window has passed", () => {
    const limited = createRateLimiter({ limit: 1, windowMs: 1000 });
    expect(limited("a", 0)).toBe(false);
    expect(limited("a", 10)).toBe(true);
    expect(limited("a", 2000)).toBe(false);
  });
  it("keeps its memory bounded", () => {
    const limited = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 });
    limited("a", 0);
    limited("b", 0);
    expect(limited("c", 0)).toBe(false);
  });
});

describe("clientIpFrom", () => {
  it("takes the first forwarded address", () => {
    expect(clientIpFrom(new Headers({ "x-forwarded-for": "192.0.2.1, 10.0.0.1" }))).toBe("192.0.2.1");
    expect(clientIpFrom(new Headers())).toBe("unknown");
  });
});
