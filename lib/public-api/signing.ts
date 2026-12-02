/**
 * Request signing between the website's server and the ERP (/api/public/v1). Node's crypto only,
 * no other imports, so the website copies this file as it is (src/server/erp-signing.ts).
 *
 * Every request carries:
 *   X-ERP-Key        the website's key id (WEBSITE_API_KEY_ID here, ERP_API_KEY_ID on the website)
 *   X-ERP-Timestamp  seconds since 1970 (refused if more than 5 minutes off)
 *   X-ERP-Signature  "v1=" + HMAC-SHA256(secret, canonical string), hex
 *   X-Visitor-IP     the visitor's IP as the website saw it (for per-visitor limits)
 *   Idempotency-Key  on create calls: the same key twice makes one record
 * The signature covers the method, path with query, timestamp, visitor IP, request key and a
 * SHA-256 of the exact body, so none of them can be changed in transit.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const HEADER = {
  key: "x-erp-key",
  timestamp: "x-erp-timestamp",
  signature: "x-erp-signature",
  visitorIp: "x-visitor-ip",
  idempotencyKey: "idempotency-key",
} as const;

/** Requests older (or newer) than this are refused. */
export const MAX_SKEW_SECONDS = 5 * 60;

export interface SignInput {
  method: string;
  /** Path with query string, e.g. "/api/public/v1/halls/auditorium/availability?from=2026-12-01&to=2026-12-31". */
  path: string;
  timestamp: number;
  visitorIp: string;
  idempotencyKey: string;
  body: string;
}

export const bodyHash = (body: string) => createHash("sha256").update(body, "utf8").digest("hex");

export function canonicalString(i: SignInput): string {
  return ["v1", String(i.timestamp), i.method.toUpperCase(), i.path, i.visitorIp, i.idempotencyKey, bodyHash(i.body)].join("\n");
}

export function sign(secret: string, i: SignInput): string {
  return `v1=${createHmac("sha256", secret).update(canonicalString(i)).digest("hex")}`;
}

/** Constant-time comparison of a received signature with the expected one. */
export function signatureMatches(secret: string, i: SignInput, received: string): boolean {
  const want = Buffer.from(sign(secret, i));
  const got = Buffer.from(received);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The headers for one request (what the website's ERP client sends). */
export function signedHeaders(keyId: string, secret: string, i: SignInput): Record<string, string> {
  return {
    [HEADER.key]: keyId,
    [HEADER.timestamp]: String(i.timestamp),
    [HEADER.signature]: sign(secret, i),
    [HEADER.visitorIp]: i.visitorIp,
    ...(i.idempotencyKey ? { [HEADER.idempotencyKey]: i.idempotencyKey } : {}),
    ...(i.body ? { "content-type": "application/json" } : {}),
  };
}
