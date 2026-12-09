/**
 * The invoice auto-fill route's own logic with the sign-in layer, Blob storage, Gemini and the database
 * replaced by mocks. Ported from the original app's lib/invoice-autofill-route.test.ts. (The refusals for a
 * signed-out / organisation-less / unauthorised person and the organisation isolation are checked against a
 * real database in tests/payadv-email.db.test.ts.)
 */
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readOrgSettings } from "@/lib/payadv/org-settings";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  head: vi.fn(),
  get: vi.fn(),
  generate: vi.fn(),
  gate: vi.fn(),
  vendors: [] as unknown[],
  vendorWhere: undefined as unknown,
  vendorsFail: false,
}));
vi.mock("@vercel/blob", () => ({ head: mocks.head, get: mocks.get }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mocks.generate };
  },
}));
vi.mock("@/lib/payadv/context", () => ({ routeAllowPa: mocks.gate }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async (condition: unknown) => {
          mocks.vendorWhere = condition;
          if (mocks.vendorsFail) throw new Error("db down");
          return mocks.vendors;
        },
      }),
    }),
  },
}));

import { POST } from "@/app/api/payment-desk/invoice-autofill/route";

const originalApiKey = process.env.GEMINI_API_KEY;
let userCounter = 0;
let currentUser = "";
const allowAs = (settings: Record<string, unknown> = {}) => {
  currentUser = `user-${++userCounter}`;
  mocks.gate.mockResolvedValue({ ctx: { org: { id: ORG }, user: { id: currentUser }, settings: readOrgSettings(settings) } });
};
const json = (body: unknown) => new Request("http://localhost/api/payment-desk/invoice-autofill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const VALID = { pathname: `pa/${ORG}/pending-uploads/batch/TAX_INVOICE-invoice.pdf` };
const stream = (...sizes: number[]) => new ReadableStream({ start(controller) { for (const size of sizes) controller.enqueue(new Uint8Array(size)); controller.close(); } });
const vendor = (id: string, companyName: string) => ({ id, companyName, contactPerson: null, contactPhone: null, address: null, email: null, gstin: null, udyamNumber: null });
const extraction = { billNo: "INV-7", billDate: "2026-12-01", basicAmount: 1000, gstAmount: 180, payeeName: "Acme Services Pvt. Ltd.", bankAccountNo: "0248274720", bankIfsc: "KKBK0001808", bankName: "Kotak Mahindra Bank" };

describe("invoice auto-fill route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.vendors = [];
    mocks.vendorsFail = false;
    mocks.vendorWhere = undefined;
    allowAs();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  });

  it("a refusal from the sign-in layer (401 / 403 / 404) is returned as it is, before anything is read", async () => {
    mocks.gate.mockResolvedValue({ denied: Response.json({ error: "no" }, { status: 403 }) });
    process.env.GEMINI_API_KEY = "test-key";
    const response = await POST(json(VALID));
    expect(response.status).toBe(403);
    expect(mocks.gate).toHaveBeenCalledWith("submit.create");
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("missing Gemini key: 503 with a generic message that names no env var or storage path, and the invoice is never read", async () => {
    delete process.env.GEMINI_API_KEY;
    const response = await POST(json(VALID));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ autoFill: null, error: "Invoice auto-fill is not available right now. Please fill the form manually." });
    expect(JSON.stringify(body)).not.toMatch(/GEMINI|BLOB_READ_WRITE_TOKEN|\.env|pa\//);
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("does not reveal invalid paths or try to read them", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    for (const pathname of [
      `pa/${ORG}/pending-uploads/batch/OTHER-document.pdf`,
      `pa/${ORG}/pending-uploads/batch/TAX_INVOICE-doc.exe`,
      `pending-uploads/batch/TAX_INVOICE-invoice.pdf`,
      `pa/${ORG}/pending-uploads/../../x/TAX_INVOICE-invoice.pdf`,
      `pa/${ORG}/pending-uploads/a/b/TAX_INVOICE-invoice.pdf`,
      `pa/${ORG}/TAX_INVOICE-invoice.pdf`,
      "",
    ]) {
      const response = await POST(json({ pathname }));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ autoFill: null, error: "The uploaded invoice reference is invalid. Attach the file again." });
    }
    expect((await POST(json({}))).status).toBe(400);
    expect((await POST(json(null))).status).toBe(400);
    expect(mocks.head).not.toHaveBeenCalled();
  });

  it("will not read another organisation's file, even with a valid-looking path", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const response = await POST(json({ pathname: `pa/${OTHER_ORG}/pending-uploads/batch/TAX_INVOICE-invoice.pdf` }));
    expect(response.status).toBe(400);
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("accepts Blob paths only: a direct multipart file upload is rejected without reading it", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const form = new FormData();
    form.set("file", new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" }));
    const response = await POST(new Request("http://localhost/api/payment-desk/invoice-autofill", { method: "POST", body: form }));
    expect(response.status).toBe(400);
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("rejects a stored file over the organisation's limit (10 MB by default) or of the wrong type before reading it", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    mocks.head.mockResolvedValueOnce({ size: 11 * 1024 * 1024, contentType: "application/pdf" });
    const tooBig = await POST(json(VALID));
    expect(tooBig.status).toBe(400);
    expect((await tooBig.json()).error).toBe("Use a PDF, JPEG, or PNG file no larger than 10 MB.");
    mocks.head.mockResolvedValueOnce({ size: 1000, contentType: "text/html" });
    expect((await POST(json(VALID))).status).toBe(400);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("uses the organisation's own upload limit", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    allowAs({ maxFileMb: 2 });
    mocks.head.mockResolvedValueOnce({ size: 3 * 1024 * 1024, contentType: "application/pdf" });
    const response = await POST(json(VALID));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Use a PDF, JPEG, or PNG file no larger than 2 MB.");
  });

  it("never buffers more than the limit even if the metadata understates the size", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    mocks.head.mockResolvedValueOnce({ size: 1000, contentType: "application/pdf" });
    mocks.get.mockResolvedValueOnce({ statusCode: 200, stream: stream(4 * 1024 * 1024, 4 * 1024 * 1024, 4 * 1024 * 1024) });
    const response = await POST(json(VALID));
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe("Invoice reading failed. Try again with a clearer PDF or image, or fill the form manually.");
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("rate limits per signed-in person with 429 (20 per 10 minutes per instance)", async () => {
    delete process.env.GEMINI_API_KEY;
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await POST(json(VALID))).status);
    expect(statuses.slice(0, 20).every((status) => status === 503)).toBe(true);
    expect(statuses[20]).toBe(429);
    // Someone else is not affected.
    allowAs();
    expect((await POST(json(VALID))).status).toBe(503);
  });

  describe("a readable invoice", () => {
    beforeEach(() => {
      process.env.GEMINI_API_KEY = "test-key";
      mocks.head.mockResolvedValue({ size: 1000, contentType: "application/pdf" });
      mocks.get.mockImplementation(async () => ({ statusCode: 200, stream: stream(1000) }));
      mocks.generate.mockResolvedValue({ text: JSON.stringify(extraction) });
    });

    it("returns the fields and the confidently matched vendor of this organisation, and sends the invoice with the original prompt and settings", async () => {
      mocks.vendors = [vendor("v1", "ACME SERVICES PRIVATE LIMITED"), vendor("v2", "Other Traders")];
      const response = await POST(json(VALID));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ autoFill: { ...extraction, vendor: vendor("v1", "ACME SERVICES PRIVATE LIMITED") } });
      const call = mocks.generate.mock.calls[0][0];
      expect(call.model).toBe("gemini-2.5-flash");
      expect(call.contents[0].text).toContain("Read this Indian tax invoice. Return JSON only.");
      expect(call.contents[1].inlineData).toEqual({ mimeType: "application/pdf", data: Buffer.alloc(1000).toString("base64") });
      expect(call.config).toMatchObject({ responseMimeType: "application/json", temperature: 0 });
      expect(call.config.responseJsonSchema.required).toHaveLength(8);
      expect(mocks.head).toHaveBeenCalledWith(VALID.pathname, expect.anything());
    });

    it("looks for vendors only among this organisation's active vendors", async () => {
      await POST(json(VALID));
      const query = new PgDialect().sqlToQuery(mocks.vendorWhere as SQL);
      expect(query.sql).toContain('"pa_vendors"."org_id" = $');
      expect(query.sql).toContain('"pa_vendors"."is_active" = $');
      expect(query.params).toEqual([ORG, true]);
    });

    it("no confident vendor match: vendor is null, the free-text payee is still returned", async () => {
      mocks.vendors = [vendor("v2", "Other Traders")];
      const body = await (await POST(json(VALID))).json();
      expect(body.autoFill.vendor).toBeNull();
      expect(body.autoFill.payeeName).toBe("Acme Services Pvt. Ltd.");
    });

    it("a vendor list that cannot be read only skips the matching", async () => {
      mocks.vendorsFail = true;
      const response = await POST(json(VALID));
      expect(response.status).toBe(200);
      expect((await response.json()).autoFill.vendor).toBeNull();
    });

    it("an image invoice is sent with its own type", async () => {
      mocks.head.mockResolvedValue({ size: 1000, contentType: "image/png" });
      await POST(json({ pathname: `pa/${ORG}/pending-uploads/batch/TAX_INVOICE-scan.png` }));
      expect(mocks.generate.mock.calls[0][0].contents[1].inlineData.mimeType).toBe("image/png");
    });

    it("answers 422 when nothing is readable, and 502 when the model or storage fails (without leaking the reason)", async () => {
      mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({ ...extraction, billNo: null, billDate: null, basicAmount: null, gstAmount: null, payeeName: null, bankAccountNo: null, bankIfsc: null, bankName: null }) });
      const empty = await POST(json(VALID));
      expect(empty.status).toBe(422);
      expect((await empty.json()).error).toBe("We couldn't identify invoice details in this file. Try a clearer scan, or fill the form manually.");
      mocks.generate.mockResolvedValueOnce({ text: "not json" });
      expect((await POST(json(VALID))).status).toBe(502);
      mocks.generate.mockRejectedValueOnce(new Error("quota exceeded for key test-key"));
      const failed = await POST(json(VALID));
      expect(failed.status).toBe(502);
      expect(JSON.stringify(await failed.json())).not.toMatch(/quota|test-key/);
      mocks.head.mockRejectedValueOnce(new Error("not found"));
      expect((await POST(json(VALID))).status).toBe(502);
    });
  });
});
