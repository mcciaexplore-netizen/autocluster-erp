/**
 * Free text on an enquiry has limits the form, the website, imports and quick add all meet (issue #38). Run on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_limits npx vitest run --project db tests/crm-text-limits.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { createLead, moveLead, TEXT_LIMITS } from "@/db/lead-writer";
import * as s from "@/db/schema";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const base = { title: "Salt spray test of 12 housings", companyName: "Demo Works Pvt Ltd", contactName: "Asha Demo", phone: "9876543210", email: "asha@demo-works.example" };

describe.skipIf(skip)("long text on an enquiry (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
  }, 180_000);
  afterAll(() => pool.end());

  it("an enquiry with ordinary text is saved", async () => {
    const lead = await createLead(db, { ...base });
    expect(lead.leadNo).toMatch(/\/EN\//);
  });

  it("each text is refused in plain words when it is longer than the limit, and nothing is saved", async () => {
    const counts = async () => (await db.select({ id: s.leads.id }).from(s.leads)).length;
    const before = await counts();
    const cases: [string, Record<string, string>, RegExp][] = [
      ["title", { title: "T".repeat(3000) }, /title under 200/],
      ["company", { companyName: "C".repeat(2000) }, /company name to 200 letters or fewer/],
      ["contact", { contactName: "P".repeat(121) }, /contact person's name to 120 letters or fewer/],
      ["designation", { designation: "D".repeat(121) }, /designation to 120 letters or fewer/],
      ["city", { city: "Y".repeat(81) }, /city to 80 letters or fewer/],
      ["details", { notes: "N".repeat(20000) }, /details to 5,000 letters or fewer/],
    ];
    for (const [name, over, message] of cases) await expect(createLead(db, { ...base, ...over }), name).rejects.toThrow(message);
    expect(await counts()).toBe(before);
  });

  it("exactly the limit is still fine", async () => {
    const lead = await createLead(db, { ...base, title: "T".repeat(200), companyName: "C".repeat(TEXT_LIMITS.companyName), notes: "N".repeat(TEXT_LIMITS.notes) });
    expect(lead.id).toBeTruthy();
  });

  it("the note on a lost enquiry is limited too", async () => {
    const lead = await createLead(db, { ...base, title: "Lost soon" });
    const stages = await db.select().from(s.crmStages).orderBy(asc(s.crmStages.sortOrder));
    const lost = stages.find((x) => x.type === "LOST")!;
    const [reason] = await db.select().from(s.crmLostReasons);
    await expect(moveLead(db, lead.id, lost.id, { lostReasonId: reason.id, lostNote: "L".repeat(TEXT_LIMITS.lostNote + 1) })).rejects.toThrow(/note to 1,000 letters or fewer/);
    await moveLead(db, lead.id, lost.id, { lostReasonId: reason.id, lostNote: "L".repeat(TEXT_LIMITS.lostNote) });
  });
});
