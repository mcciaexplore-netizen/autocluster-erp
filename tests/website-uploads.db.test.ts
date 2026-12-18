/**
 * Website attachments sent through the website's server (POST /api/public/v1/uploads and /uploads/parts):
 * signature, type and size rules, parts joined in storage, and the token the enquiry then names.
 * Storage is an in-memory stand-in, so this works the same for Vercel Blob and Amazon S3.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { signedHeaders } from "@/lib/public-api/signing";
import { cleanUpUnattachedWebsiteUploads, confirmWebsiteFiles, receiveWebsiteUploadPart, WEBSITE_UPLOAD_PART_BYTES, websiteFileProblem, websiteUploadParts } from "@/lib/website-files";
import { POST as startUpload } from "@/app/api/public/v1/uploads/route";
import { POST as sendPart } from "@/app/api/public/v1/uploads/parts/route";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));

const stored = vi.hoisted(() => new Map<string, { bytes: Buffer; contentType?: string }>());
vi.mock("@/lib/storage", () => ({
  put: async (path: string, body: Buffer, o: { contentType?: string }) => {
    stored.set(path, { bytes: Buffer.from(body), contentType: o?.contentType });
    return { pathname: path, url: `memory://${path}` };
  },
  get: async (path: string) => {
    const b = stored.get(path);
    return b ? { statusCode: 200, stream: new Blob([new Uint8Array(b.bytes)]).stream() } : null;
  },
  head: async (path: string) => {
    const b = stored.get(path);
    if (!b) throw new Error("not found");
    return { size: b.bytes.length };
  },
  del: async (paths: string | string[]) => {
    for (const p of [paths].flat()) stored.delete(p);
  },
  generateClientTokenFromReadWriteToken: async () => "unused",
}));
vi.mock("@/lib/blob", async (orig) => ({ ...(await orig<typeof import("@/lib/blob")>()), blobConfigured: () => true, blobAuth: () => ({}), blobEnv: () => "local" }));

const KEY = { keyId: "website-test", secret: "u".repeat(48) };
let n = 0;
const ctx = { params: Promise.resolve({}) };

function signed(path: string, body: unknown, visitorIp = "10.20.0.1") {
  const raw = JSON.stringify(body);
  const headers = signedHeaders(KEY.keyId, KEY.secret, {
    method: "POST",
    path,
    timestamp: Math.floor(Date.now() / 1000),
    visitorIp,
    idempotencyKey: `upload-${++n}-${Math.random().toString(36).slice(2)}`,
    body: raw,
  });
  return new Request(`http://erp.test${path}`, { method: "POST", headers, body: raw });
}
const start = (body: unknown, ip?: string) => startUpload(signed("/api/public/v1/uploads", body, ip), ctx);
const part = (body: unknown, ip?: string) => sendPart(signed("/api/public/v1/uploads/parts", body, ip), ctx);

/** A file of this size with recognisable bytes. */
const fileOf = (size: number) => Buffer.from(Array.from({ length: size }, (_, i) => (i * 7 + 3) % 251));
const b64 = (b: Buffer) => b.toString("base64");
const slice = (f: Buffer, i: number) => f.subarray(i * WEBSITE_UPLOAD_PART_BYTES, (i + 1) * WEBSITE_UPLOAD_PART_BYTES);

describe.skipIf(skip)("website attachments through the website's server (database)", () => {
  const prev = { id: process.env.WEBSITE_API_KEY_ID, secret: process.env.WEBSITE_API_SECRET };
  beforeAll(() => {
    process.env.WEBSITE_API_KEY_ID = KEY.keyId;
    process.env.WEBSITE_API_SECRET = KEY.secret;
  });
  afterAll(async () => {
    for (const [k, v] of [["WEBSITE_API_KEY_ID", prev.id], ["WEBSITE_API_SECRET", prev.secret]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await pool.end();
  });
  beforeEach(async () => {
    stored.clear();
    await db.delete(s.apiRequests);
    await db.delete(s.apiRateHits);
  });
  afterEach(() => vi.useRealTimers());

  it("a small file arrives in one request: stored privately at once, ready for the enquiry", async () => {
    const f = fileOf(40_000);
    const res = await start({ fileName: "Bracket drawing.pdf", size: f.length, data: b64(f) });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ parts: 1, complete: true, partBytes: WEBSITE_UPLOAD_PART_BYTES });
    const [row] = await db.select().from(s.websiteFiles).innerJoin(s.files, eq(s.files.id, s.websiteFiles.fileId)).where(eq(s.websiteFiles.token, body.token));
    expect(row.files).toMatchObject({ kind: "WEBSITE", fileName: "Bracket drawing.pdf", mime: "application/pdf", size: 40_000 });
    expect(row.files.blobPath).toMatch(/^local\/website\/[0-9a-f-]{36}\/Bracket-drawing.pdf$/);
    expect(stored.get(row.files.blobPath)?.bytes.equals(f)).toBe(true);
    expect(stored.get(row.files.blobPath)?.contentType).toBe("application/pdf");
    // The enquiry's check (head in storage) finds it.
    expect(await confirmWebsiteFiles(db, [body.token], new Date())).toHaveLength(1);
  });

  it("a large file arrives in parts; the last part joins them and the parts are removed", async () => {
    const size = 2 * WEBSITE_UPLOAD_PART_BYTES + 1234;
    const f = fileOf(size);
    expect(websiteUploadParts(size)).toBe(3);
    const first = await start({ fileName: "housing.step", size, data: b64(slice(f, 0)) });
    expect(first.status).toBe(201);
    const { token, parts, complete } = await first.json();
    expect([parts, complete]).toEqual([3, false]);
    // Not finished yet: the enquiry is refused with a plain message.
    await expect(confirmWebsiteFiles(db, [token], new Date())).rejects.toThrow("didn't finish uploading");

    // A part with the wrong length, or out of range, is refused.
    expect((await part({ token, index: 1, data: b64(Buffer.from("short")) })).status).toBe(409);
    expect((await part({ token, index: 3, data: b64(slice(f, 1)) })).status).toBe(409);
    // The last part before a middle one: a part is missing.
    const early = await part({ token, index: 2, data: b64(slice(f, 2)) });
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe("Part of the file is missing. Please attach it again.");

    const p1 = await part({ token, index: 1, data: b64(slice(f, 1)) });
    expect(await p1.json()).toMatchObject({ complete: false });
    const p2 = await part({ token, index: 2, data: b64(slice(f, 2)) });
    expect(p2.status).toBe(200);
    expect(await p2.json()).toMatchObject({ token, complete: true });

    const [row] = await db.select({ path: s.files.blobPath }).from(s.websiteFiles).innerJoin(s.files, eq(s.files.id, s.websiteFiles.fileId)).where(eq(s.websiteFiles.token, token));
    expect(stored.get(row.path)?.bytes.equals(f)).toBe(true);
    expect([...stored.keys()]).toEqual([row.path]);
    const confirmed = await confirmWebsiteFiles(db, [token], new Date());
    expect(confirmed).toHaveLength(1);
    // Once attached, no more parts are taken for it.
    expect((await part({ token, index: 2, data: b64(slice(f, 2)) })).status).toBe(409);
  });

  it("refuses other types, files over 25 MB, a mismatched first part, unknown tokens and unsigned calls", async () => {
    const exe = await start({ fileName: "setup.exe", size: 10, data: b64(fileOf(10)) });
    expect(exe.status).toBe(409);
    expect((await exe.json()).error).toMatch(/^\.exe files can't be attached/);
    // The Incubation Centre's pitch deck may be PowerPoint.
    expect([websiteFileProblem({ fileName: "pitch.pptx", size: 10 }), websiteFileProblem({ fileName: "pitch.ppt", size: 10 })]).toEqual([null, null]);
    const big = await start({ fileName: "big.zip", size: 26 * 1024 * 1024, data: b64(fileOf(WEBSITE_UPLOAD_PART_BYTES)) });
    expect((await big.json()).error).toBe("This file is larger than 25 MB. Please choose a smaller one.");
    expect((await start({ fileName: "a.pdf", size: 500, data: b64(fileOf(400)) })).status).toBe(409);
    expect((await start({ fileName: "a.pdf", size: 500, data: "not base64!" })).status).toBe(422);
    expect((await part({ token: "no-such-token", index: 1, data: b64(fileOf(10)) })).status).toBe(409);
    const unsigned = await startUpload(new Request("http://erp.test/api/public/v1/uploads", { method: "POST", body: "{}" }), ctx);
    expect(unsigned.status).toBe(401);
    expect(stored.size).toBe(0);
    expect(await db.select().from(s.websiteFiles).innerJoin(s.files, eq(s.files.id, s.websiteFiles.fileId)).where(eq(s.files.fileName, "setup.exe"))).toHaveLength(0);
  });

  it("an upload left unfinished for over an hour is refused", async () => {
    const size = WEBSITE_UPLOAD_PART_BYTES + 10;
    const f = fileOf(size);
    const { token } = await (await start({ fileName: "late.dwg", size, data: b64(slice(f, 0)) })).json();
    await expect(receiveWebsiteUploadPart(db, { token, index: 1, data: slice(f, 1) }, new Date(Date.now() + 61 * 60_000))).rejects.toThrow("This upload has expired");
  });
  it("the nightly clean-up removes uploads never attached after a day (file, waiting parts, records), never attached ones", async () => {
    const size = WEBSITE_UPLOAD_PART_BYTES + 10;
    const f = fileOf(size);
    const abandoned = await (await start({ fileName: "gave-up.step", size, data: b64(slice(f, 0)) })).json();
    const small = fileOf(50);
    const kept = await (await start({ fileName: "kept.pdf", size: small.length, data: b64(small) })).json();
    await db.update(s.websiteFiles).set({ confirmedAt: new Date() }).where(eq(s.websiteFiles.token, kept.token));
    const before = stored.size;
    expect(await cleanUpUnattachedWebsiteUploads(db, new Date())).toBe(0);
    expect(await cleanUpUnattachedWebsiteUploads(db, new Date(Date.now() + 25 * 60 * 60_000))).toBeGreaterThanOrEqual(1);
    expect(stored.size).toBeLessThan(before);
    expect(await db.select().from(s.websiteFiles).where(eq(s.websiteFiles.token, abandoned.token))).toHaveLength(0);
    expect(await db.select().from(s.websiteFiles).where(eq(s.websiteFiles.token, kept.token))).toHaveLength(1);
  });
});
