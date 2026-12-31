import { createDb, createPool, type DB, type Tx } from "@/db/client";
import { createQuotation } from "@/db/quote-writer";
import * as s from "@/db/schema";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { eq, sql } from "drizzle-orm";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? `postgres://${process.env.USER ?? "postgres"}@localhost:5432/acdri_test`;

export function testDb() {
  const pool = createPool(TEST_DB_URL, 12);
  return { db: createDb(pool), pool };
}

/**
 * Two tables `wipe` does not empty, which an earlier test file in the same database may have filled: the Lab work forms (document numbers
 * typed by a test or loaded by the Lab demo; `ensureLabDefaults` puts the defaults back) and the Attendance notices. A test that looks at
 * "what is in the database after a fresh load" calls this right after `wipe`, so it does not depend on which file ran before it.
 */
export async function clearWipeLeftovers(db: DB | Tx) {
  await db.execute(sql`DELETE FROM lab_forms`);
  await db.execute(sql`DELETE FROM hr_notifications`);
  await db.execute(sql`DELETE FROM dash_settings`);
  await db.execute(sql`DELETE FROM adm_settings`);
  await db.execute(sql`DELETE FROM trn_settings`);
  await db.execute(sql`DELETE FROM inc_settings`);
  await db.execute(sql`DELETE FROM dash_figures`);
  await db.execute(sql`DELETE FROM dash_history`);
  // Settings that a test file may have left set and that the demo loaders read (Issues #73 and #74): a database made by db:reset has Maintenance
  // on its default (Warn, row made on first use) and Purchase with nothing set up, so the loaders start from that.
  await db.execute(sql`DELETE FROM mnt_settings`);
  await db.execute(sql`DELETE FROM pur_number_series`);
  await db.execute(sql`DELETE FROM pur_counters WHERE key LIKE 'REQUEST|%' OR key LIKE 'PCS|%' OR key LIKE 'PO|%' OR key LIKE 'GRN|%'`);
  await db.execute(sql`DELETE FROM pur_settings`);
  await db.execute(sql`DELETE FROM pur_bands`);
}

export async function freshDemoData(db: DB) {
  await db.transaction(async (tx) => {
    await wipe(tx);
    await loadDemoData(tx, { quiet: true });
  });
}

/** Creates a quotation for a demo customer with the named services. */
export async function makeQuote(db: DB, companyLike: string, lines: { name: string; q: { ccPerPart?: number; parts?: number; hours?: number; samples?: number } }[]) {
  const [c] = (await db.select().from(s.customers)).filter((x) => x.companyName.includes(companyLike));
  const svcs = await db.select().from(s.services);
  const today = "2026-11-19";
  return createQuotation(db, {
    customerId: c.id,
    quoteDate: today,
    validUntil: "2026-12-19",
    subject: "Test",
    notes: null,
    terms: "-",
    status: "SENT",
    lines: lines.map((l, i) => {
      const svc = svcs.find((x) => x.name === l.name)!;
      return { key: `k${i}`, serviceId: svc.id, deptCode: svc.deptCode, description: svc.name, unitType: svc.unitType, unitLabel: svc.unitLabel, customRatePaise: null, ...l.q };
    }),
  });
}

export async function ticketsOf(db: DB, quotationId: string) {
  return db.select().from(s.tickets).where(eq(s.tickets.quotationId, quotationId)).orderBy(s.tickets.seq);
}

/** An approved in-house feasibility form that says Feasible, so the enquiry can be quoted (Issue #131). */
export async function markFeasible(db: DB, leadId: string) {
  await db.insert(s.labFeasibility).values({ leadId, formDate: "2026-12-01", decision: "Feasible", status: "APPROVED" }).onConflictDoNothing();
}
