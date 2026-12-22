/**
 * "Create quotation" without an enquiry (Issue #94): a quotation is made from an enquiry, so the page lists the enquiries that can be quoted
 * (the quoting steps only, none deleted, only the ones the person may open) and each one opens ACDRI's sheet.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_choose_enquiry npx vitest run --project db tests/quotations-choose-enquiry.db.test.ts
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation } from "@/db/org-writer";
import { QUOTE_STAGE_KEYS } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, person, userFor } from "./maintenance-helpers";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Create quotation: choose an enquiry first (Issue #94)", () => {
  let quoting: string; // a stage the sheet can be made from
  let early: string; // a stage it can't
  const ids: Record<string, string> = {};
  let customerId = "";
  let otherCustomerId = "";

  const make = async (title: string, deptCodes: string[], stageId: string) => {
    const company = await createCompany(db, { name: `${title} Works Pvt Ltd`, addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019" });
    const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100001", email: "asha@choose-test.example", deptCodes });
    await db.update(s.leads).set({ stageId }).where(eq(s.leads.id, lead.id));
    return lead.id;
  };

  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    const stages = await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder);
    quoting = stages.find((st) => (QUOTE_STAGE_KEYS as readonly string[]).includes(st.key ?? ""))!.id;
    early = stages.find((st) => !(QUOTE_STAGE_KEYS as readonly string[]).includes(st.key ?? "") && st.type === "OPEN")!.id;
    [{ id: customerId }, { id: otherCustomerId }] = await db.select({ id: s.customers.id }).from(s.customers).limit(2);

    ids.env = await make("Salt spray of housings", ["ENV"], quoting);
    ids.rpl = await make("Rubber ageing test", ["RPL"], quoting);
    ids.early = await make("Only a first call so far", ["ENV"], early);
    ids.gone = await make("Deleted enquiry", ["ENV"], quoting);
    await db.update(s.leads).set({ deletedAt: new Date() }).where(eq(s.leads.id, ids.gone));
    await db.update(s.leads).set({ customerId }).where(eq(s.leads.id, ids.env));
    await db.update(s.leads).set({ customerId: otherCustomerId }).where(eq(s.leads.id, ids.rpl));
    const quotationPerson = await person(db, "Quotation Role Tester");
    await giveLevel(db, quotationPerson, 2);
    current = await userFor(db, quotationPerson);
  }, 300_000);

  it("lists the enquiries at the quoting steps, and leaves out earlier steps and deleted ones", async () => {
    const { listQuotableEnquiries } = await import("@/lib/quotes-data");
    const got = await listQuotableEnquiries();
    const gotIds = got.map((e) => e.id);
    expect(gotIds).toEqual(expect.arrayContaining([ids.env, ids.rpl]));
    expect(gotIds).not.toContain(ids.early);
    expect(gotIds).not.toContain(ids.gone);
    const env = got.find((e) => e.id === ids.env)!;
    expect(env).toMatchObject({ title: "Salt spray of housings", companyName: "Salt spray of housings Works Pvt Ltd", deptCodes: ["ENV"] });
    expect(env.leadNo).toBeTruthy();
    expect(env.stageName).toBeTruthy();
  });

  it("can be narrowed to one customer's enquiries", async () => {
    const { listQuotableEnquiries } = await import("@/lib/quotes-data");
    expect((await listQuotableEnquiries({ customerId })).map((e) => e.id)).toEqual([ids.env]);
    expect((await listQuotableEnquiries({ customerId: otherCustomerId })).map((e) => e.id)).toEqual([ids.rpl]);
  });

  it("shows a person who sees only their own departments just those enquiries, the same rule as the sheet", async () => {
    const { listQuotableEnquiries } = await import("@/lib/quotes-data");
    const base = current!;
    current = {
      ...base,
      allDepartments: false,
      departments: ["ENV"],
      grants: buildGrants([{ scopeOwnDepartments: true, permissions: ["quotes.edit", "crm.view"] }], { allDepartments: false, departments: ["ENV"] }),
    } as CurrentUser;
    try {
      const got = (await listQuotableEnquiries()).map((e) => e.id);
      expect(got).toContain(ids.env);
      expect(got).not.toContain(ids.rpl);
    } finally {
      current = base;
    }
  });

  it("is only for people who may make quotations", async () => {
    const { listQuotableEnquiries } = await import("@/lib/quotes-data");
    const base = current!;
    current = { ...base, grants: buildGrants([{ scopeOwnDepartments: false, permissions: ["quotes.view", "crm.view"] }], { allDepartments: true, departments: [] }) } as CurrentUser;
    try {
      await expect(listQuotableEnquiries()).rejects.toThrow();
    } finally {
      current = base;
    }
  });
});
