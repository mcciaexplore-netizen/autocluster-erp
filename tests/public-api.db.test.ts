import { eq } from "drizzle-orm";
import { z } from "zod";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { lookupGstin } from "@/lib/gst-lookup";
import { handlePublicRequest, ok, type ApiResult, type PublicContext } from "@/lib/public-api/server";
import { PER_VISITOR } from "@/lib/public-api/limits";
import { signedHeaders } from "@/lib/public-api/signing";
import { confirmWebsiteFiles, signWebsiteUpload, websiteFileProblem } from "@/lib/website-files";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
afterAll(async () => {
  await pool.end();
});

const KEY = { keyId: "website-test", secret: "x".repeat(48) };
const NOW = new Date("2026-12-02T06:00:00Z");
const secs = (d: Date) => Math.floor(d.getTime() / 1000);
let ip = 0;

/** A signed request, as the website's ERP client makes it. */
function signed(o: { method?: string; path?: string; body?: unknown; at?: Date; key?: string; secret?: string; idem?: string; visitorIp?: string } = {}) {
  const method = o.method ?? "POST";
  const path = o.path ?? "/api/public/v1/test";
  const body = o.body === undefined ? "" : JSON.stringify(o.body);
  const headers = signedHeaders(o.key ?? KEY.keyId, o.secret ?? KEY.secret, {
    method,
    path,
    timestamp: secs(o.at ?? NOW),
    visitorIp: o.visitorIp ?? "10.0.0.1",
    idempotencyKey: o.idem ?? "",
    body,
  });
  return new Request(`http://erp.test${path}`, { method, headers, body: body || undefined });
}

/** A test endpoint that saves one record (a saved GST company) per successful call. */
const schema = z.object({ gstin: z.string().length(15, "Enter a 15-character GSTIN.") });
const create = { endpoint: "POST /test", limit: "enquiry" as const, create: true, schema };
const saves = async ({ db, body }: PublicContext<z.infer<typeof schema>>): Promise<ApiResult> => {
  await db.insert(s.gstCompanies).values({ gstin: body.gstin, source: "lookup" });
  return ok({ saved: body.gstin }, 201);
};
const call = (req: Request, at = NOW, handler = saves, opts: typeof create | { endpoint: string; limit: "read" } = create) =>
  handlePublicRequest(db, opts as typeof create, handler, req, {}, at, KEY);

describe.skipIf(skip)("website API front door (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.apiRequests);
    await db.delete(s.apiRateHits);
    await db.delete(s.gstCompanies);
  });
  const nextIp = () => `10.1.${Math.floor(++ip / 200)}.${ip % 200}`;

  it("refuses unsigned, wrongly signed, other-key and expired requests; refuses a replay", async () => {
    const body = { gstin: "27AABCS1234K1Z5" };
    expect((await handlePublicRequest(db, create, saves, signed({ body, idem: "key-00001" }), {}, NOW, null)).status).toBe(503);
    expect((await call(new Request("http://erp.test/api/public/v1/test", { method: "POST", body: JSON.stringify(body) }))).status).toBe(401);
    expect((await call(signed({ body, idem: "key-00001", secret: "y".repeat(48) }))).status).toBe(401);
    expect((await call(signed({ body, idem: "key-00001", key: "someone-else" }))).status).toBe(401);
    const old = signed({ body, idem: "key-00001", at: new Date(NOW.getTime() - 6 * 60_000) });
    const expired = await call(old);
    expect(expired.status).toBe(401);
    expect((await expired.json()).error).toBe("This request has expired. Please try again.");
    // A body changed after signing.
    const tampered = signed({ body, idem: "key-00001" });
    expect((await call(new Request(tampered.url, { method: "POST", headers: tampered.headers, body: JSON.stringify({ gstin: "27AAAAA0000A1Z5" }) }))).status).toBe(401);
    expect(await db.select().from(s.gstCompanies)).toHaveLength(0);

    // The same signed request twice: the second is a replay.
    const first = signed({ body, idem: "key-00002" });
    const again = new Request(first.url, { method: "POST", headers: first.headers, body: JSON.stringify(body) });
    expect((await call(first)).status).toBe(201);
    const replay = await call(again);
    expect(replay.status).toBe(409);
    expect((await replay.json()).error).toBe("This request was already received.");
    expect(await db.select().from(s.gstCompanies)).toHaveLength(1);
  });

  it("the same request key twice makes one record and gives the first answer again; a create needs a key", async () => {
    const body = { gstin: "27AABCS1234K1Z5" };
    const a = await call(signed({ body, idem: "form-123456", visitorIp: nextIp() }));
    // The website retries a minute later (signed again with a new time).
    const b = await call(signed({ body, idem: "form-123456", visitorIp: nextIp(), at: new Date(NOW.getTime() + 60_000) }), new Date(NOW.getTime() + 60_000));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await b.json()).toEqual({ saved: "27AABCS1234K1Z5" });
    expect(b.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await db.select().from(s.gstCompanies)).toHaveLength(1);
    // Two copies at the same moment: still one record.
    const [c, d] = await Promise.all([call(signed({ body: { gstin: "27AAAAA0000A1Z5" }, idem: "form-777777", visitorIp: nextIp() })), call(signed({ body: { gstin: "27AAAAA0000A1Z5" }, idem: "form-777777", visitorIp: nextIp(), at: new Date(NOW.getTime() + 1000) }))]);
    // One makes the record; the other either gets that answer back or "still being handled" (409).
    expect([c.status, d.status]).toContain(201);
    expect([c.status, d.status].every((x) => x === 201 || x === 409)).toBe(true);
    expect(await db.select().from(s.gstCompanies).where(eq(s.gstCompanies.gstin, "27AAAAA0000A1Z5"))).toHaveLength(1);
    expect((await call(signed({ body, visitorIp: nextIp() }))).status).toBe(400);
  });

  it("checks the body again (plain field messages); a failure on our side lets the retry run", async () => {
    const bad = await call(signed({ body: { gstin: "short" }, idem: "form-badbad", visitorIp: nextIp() }));
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ error: "Please check the highlighted fields.", errors: { gstin: "Enter a 15-character GSTIN." } });
    let tries = 0;
    const flaky = async (ctx: PublicContext<z.infer<typeof schema>>) => {
      if (++tries === 1) throw new Error("database hiccup");
      return saves(ctx);
    };
    const first = await call(signed({ body: { gstin: "27AABCS1234K1Z5" }, idem: "form-flaky1", visitorIp: nextIp() }), NOW, flaky);
    expect(first.status).toBe(500);
    expect((await first.json()).error).toMatch(/^Something went wrong on our side/);
    const retry = await call(signed({ body: { gstin: "27AABCS1234K1Z5" }, idem: "form-flaky1", visitorIp: nextIp(), at: new Date(NOW.getTime() + 5000) }), new Date(NOW.getTime() + 5000), flaky);
    expect(retry.status).toBe(201);
  });

  it("limits each visitor connection (enquiries: 5 per 10 minutes), and reads separately", async () => {
    const visitor = nextIp();
    const results = [];
    for (let i = 0; i < PER_VISITOR.enquiry + 1; i++) {
      results.push((await call(signed({ body: { gstin: `27AABCS${String(1000 + i)}K1Z5` }, idem: `form-rate-${i}0000`, visitorIp: visitor, at: new Date(NOW.getTime() + i) }), NOW)).status);
    }
    expect(results).toEqual([201, 201, 201, 201, 201, 429]);
    const read = await call(signed({ method: "GET", visitorIp: visitor }), NOW, async () => ok({ ok: true }), { endpoint: "GET /test", limit: "read" });
    expect(read.status).toBe(200);
    // Another visitor isn't held back.
    expect((await call(signed({ body: { gstin: "27AABCS9999K1Z5" }, idem: "form-other1", visitorIp: nextIp() }))).status).toBe(201);
  });
});

describe.skipIf(skip)("GST lookup (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.gstCompanies);
  });
  const answer = { lgnm: "KALE ENGINEERING PRIVATE LIMITED", tradeNam: "Kale Engineering", sts: "Active", pradr: { adr: "Plot 4, MIDC Bhosari, Pune", addr: { stcd: "Maharashtra", pncd: "411026" } } };

  it("ERP customer first, then details found before (180 days), then the lookup service (saved)", async () => {
    const [c] = await db.select().from(s.customers).limit(1);
    await db.update(s.customers).set({ gstin: "27AABCS1234K1Z5" }).where(eq(s.customers.id, c.id));
    const fromCustomer = await lookupGstin(db, "27AABCS1234K1Z5", NOW);
    expect(fromCustomer).toMatchObject({ found: true, source: "customer", customerId: c.id, company: { legalName: c.companyName } });

    const prev = { url: process.env.GST_VERIFY_API_URL, key: process.env.GST_VERIFY_API_KEY };
    delete process.env.GST_VERIFY_API_URL;
    expect(await lookupGstin(db, "27AAKCK1234M1Z9", NOW)).toEqual({ found: false, reason: "not-configured" });
    process.env.GST_VERIFY_API_URL = "https://gsp.example/gstin";
    process.env.GST_VERIFY_API_KEY = "k";
    let calls = 0;
    const fetcher = (async (url: string) => {
      calls++;
      return url.endsWith("27AAKCK1234M1Z9") ? Response.json(answer) : new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    try {
      expect(await lookupGstin(db, "27AAKCK1234M1Z9", NOW, fetcher)).toEqual({
        found: true,
        source: "lookup",
        company: { gstin: "27AAKCK1234M1Z9", legalName: "KALE ENGINEERING PRIVATE LIMITED", tradeName: "Kale Engineering", address: "Plot 4, MIDC Bhosari, Pune", state: "Maharashtra", pincode: "411026", status: "Active" },
      });
      expect((await lookupGstin(db, "27AAKCK1234M1Z9", new Date(NOW.getTime() + 100 * 86_400_000), fetcher)).found && calls).toBe(1); // saved: no second call
      await lookupGstin(db, "27AAKCK1234M1Z9", new Date(NOW.getTime() + 200 * 86_400_000), fetcher); // older than 180 days: asked again
      expect(calls).toBe(2);
      expect(await lookupGstin(db, "27ZZZZZ9999Z1Z9", NOW, fetcher)).toEqual({ found: false, reason: "not-found" });
    } finally {
      if (prev.url === undefined) delete process.env.GST_VERIFY_API_URL;
      else process.env.GST_VERIFY_API_URL = prev.url;
      if (prev.key === undefined) delete process.env.GST_VERIFY_API_KEY;
      else process.env.GST_VERIFY_API_KEY = prev.key;
    }
  });
});

describe.skipIf(skip)("website attachments (database)", () => {
  it("the website's file rules; a private upload ticket per file; attached only once it's in storage", async () => {
    expect(websiteFileProblem({ fileName: "part.STEP", size: 1000 })).toBeNull();
    expect(websiteFileProblem({ fileName: "virus.exe", size: 1000 })).toMatch(/^\.exe files can't be attached/);
    expect(websiteFileProblem({ fileName: "big.pdf", size: 26 * 1024 * 1024 })).toBe("This file is larger than 25 MB. Please choose a smaller one.");
    const prev = process.env.BLOB_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore123_secretsecretsecret";
    try {
      const up = await signWebsiteUpload(db, { fileName: "Bracket drawing (rev 2).dwg", size: 120_000 }, "local", NOW);
      expect(up.uploadPath).toMatch(/^local\/website\/[0-9a-f-]{36}\/Bracket-drawing-rev-2-.dwg$/);
      expect(up.token).toMatch(/^[\w-]{32}$/);
      expect(up.clientToken.startsWith("vercel_blob_client_teststore123_")).toBe(true);
      const [f] = await db.select().from(s.files).where(eq(s.files.blobPath, up.uploadPath));
      expect(f).toMatchObject({ kind: "WEBSITE", fileName: "Bracket drawing (rev 2).dwg", mime: "application/octet-stream" });

      await expect(confirmWebsiteFiles(db, [up.token], NOW, async () => null)).rejects.toThrow("An attached file didn't finish uploading.");
      await expect(confirmWebsiteFiles(db, ["no-such-token"], NOW, async () => ({ size: 1 }))).rejects.toThrow("didn't finish uploading");
      const ok1 = await confirmWebsiteFiles(db, [up.token], NOW, async () => ({ size: 118_000 }));
      expect(ok1).toEqual([{ token: up.token, fileId: f.id, fileName: "Bracket drawing (rev 2).dwg" }]);
      expect((await db.select().from(s.files).where(eq(s.files.id, f.id)))[0].size).toBe(118_000);
      // Confirmed once: storage isn't asked again.
      expect(await confirmWebsiteFiles(db, [up.token], NOW, async () => null)).toHaveLength(1);
    } finally {
      if (prev === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = prev;
    }
  });
});
