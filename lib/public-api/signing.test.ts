import { describe, expect, it } from "vitest";
import { canonicalString, HEADER, sign, signatureMatches, signedHeaders } from "./signing";

const SECRET = "s".repeat(40);
const base = { method: "POST", path: "/api/public/v1/enquiries", timestamp: 1_790_000_000, visitorIp: "49.36.1.2", idempotencyKey: "abc12345", body: '{"a":1}' };

describe("request signing", () => {
  it("signs the method, path, time, visitor IP, request key and exact body", () => {
    expect(canonicalString(base).split("\n")).toHaveLength(7);
    expect(signatureMatches(SECRET, base, sign(SECRET, base))).toBe(true);
    for (const changed of [
      { ...base, method: "GET" },
      { ...base, path: "/api/public/v1/enquiries?x=1" },
      { ...base, timestamp: base.timestamp + 1 },
      { ...base, visitorIp: "1.1.1.1" },
      { ...base, idempotencyKey: "abc12346" },
      { ...base, body: '{"a":2}' },
    ]) {
      expect(signatureMatches(SECRET, changed, sign(SECRET, base))).toBe(false);
    }
    expect(signatureMatches("t".repeat(40), base, sign(SECRET, base))).toBe(false);
    expect(signatureMatches(SECRET, base, "v1=short")).toBe(false);
  });

  it("builds the headers the website sends", () => {
    const h = signedHeaders("site-1", SECRET, base);
    expect(h[HEADER.key]).toBe("site-1");
    expect(h[HEADER.timestamp]).toBe("1790000000");
    expect(h[HEADER.signature]).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(h[HEADER.idempotencyKey]).toBe("abc12345");
    expect(signedHeaders("site-1", SECRET, { ...base, idempotencyKey: "", body: "" })).not.toHaveProperty(HEADER.idempotencyKey);
  });
});
