import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { writeAudit, writeAuditSafe } from "@/db/payadv/audit-writer";
import { allocateRequestSerial, allocateSerial } from "@/db/payadv/serial-writer";
import * as pa from "@/db/schema-payadv";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let counter = 0;
/** A bare organisation (no defaults seeded): the numbering and audit writers need only the row. */
async function newOrg(label: string) {
  counter += 1;
  const code = `${label}${counter}${Date.now() % 100000}`.toUpperCase().slice(0, 12);
  const [org] = await db.insert(pa.paOrganizations).values({ name: `Org ${code}`, code }).returning();
  return org;
}

// Instants that are comfortably inside the day in India, so they never straddle a boundary by accident.
const IN_FY_2026_27 = new Date("2027-03-31T06:00:00.000Z"); // 31 Mar 2027, 11:30 IST
const IN_FY_2027_28 = new Date("2027-04-01T06:00:00.000Z"); // 1 Apr 2027, 11:30 IST

afterAll(() => pool.end());

describe.skipIf(skip)("Payment Desk numbering (database)", () => {
  it("hands out 1..10 with no gaps and no duplicates when 10 submissions run at the same time", async () => {
    const org = await newOrg("CONC");
    const results = await Promise.all(Array.from({ length: 10 }, () => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date: IN_FY_2026_27 }))));
    const numbers = results.map((serial) => Number(serial.split("/").pop())).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(results).size).toBe(10);
    expect(results.every((serial) => serial.startsWith(`${org.code}/2026-27/`))).toBe(true);
    expect([...results].sort()[0]).toBe(`${org.code}/2026-27/0001`);
  });

  it("formats <prefix>/<financial year>/<4 digits> with the prefix the caller passes", async () => {
    const org = await newOrg("FMT");
    const serial = await db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "CASH_VOUCHER", prefix: `CASH/${org.code}`, date: IN_FY_2026_27 }));
    expect(serial).toBe(`CASH/${org.code}/2026-27/0001`);
  });

  it("resets the count for each organisation at the 31 March -> 1 April boundary (judged in India time)", async () => {
    const org = await newOrg("FY");
    const next = (date: Date) => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date }));
    expect(await next(IN_FY_2026_27)).toBe(`${org.code}/2026-27/0001`);
    expect(await next(IN_FY_2026_27)).toBe(`${org.code}/2026-27/0002`);
    expect(await next(IN_FY_2027_28)).toBe(`${org.code}/2027-28/0001`);
    expect(await next(IN_FY_2026_27)).toBe(`${org.code}/2026-27/0003`);
    expect(await next(IN_FY_2027_28)).toBe(`${org.code}/2027-28/0002`);
    // 19:00 UTC on 31 March is already 00:30 IST on 1 April.
    expect(await next(new Date("2027-03-31T19:00:00.000Z"))).toBe(`${org.code}/2027-28/0003`);
    expect(await next(new Date("2027-03-31T18:29:59.000Z"))).toBe(`${org.code}/2026-27/0004`);
  });

  it("keeps two organisations' counters completely independent", async () => {
    const a = await newOrg("ORGA");
    const b = await newOrg("ORGB");
    const next = (org: { id: string; code: string }) => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date: IN_FY_2026_27 }));
    expect(await next(a)).toBe(`${a.code}/2026-27/0001`);
    expect(await next(a)).toBe(`${a.code}/2026-27/0002`);
    expect(await next(b)).toBe(`${b.code}/2026-27/0001`);
    // Even with the very same prefix, the counters are per organisation.
    const same = (org: { id: string }) => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "REFUND", prefix: "REF/SHARED", date: IN_FY_2026_27 }));
    const [x, y] = await Promise.all([same(a), same(b)]);
    expect(x).toBe("REF/SHARED/2026-27/0001");
    expect(y).toBe("REF/SHARED/2026-27/0001");
    const rows = await db.select().from(pa.paSerialCounters).where(eq(pa.paSerialCounters.orgId, a.id));
    expect(rows.map((r) => [r.series, r.lastNumber]).sort()).toEqual([["PAYMENT_ADVICE", 2], ["REFUND", 1]]);
  });

  it("keeps the three series (Payment Advice, Cash Voucher, Refund) independent within one organisation and year", async () => {
    const org = await newOrg("SER");
    const next = (series: "PAYMENT_ADVICE" | "CASH_VOUCHER" | "REFUND") => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series, prefix: series, date: IN_FY_2026_27 }));
    await next("PAYMENT_ADVICE");
    await next("PAYMENT_ADVICE");
    await next("PAYMENT_ADVICE");
    expect(await next("CASH_VOUCHER")).toBe("CASH_VOUCHER/2026-27/0001");
    expect(await next("REFUND")).toBe("REFUND/2026-27/0001");
    expect(await next("PAYMENT_ADVICE")).toBe("PAYMENT_ADVICE/2026-27/0004");
    expect(await next("CASH_VOUCHER")).toBe("CASH_VOUCHER/2026-27/0002");
  });

  it("never burns a number when the submission rolls back", async () => {
    const org = await newOrg("RB");
    const next = () => db.transaction((tx) => allocateSerial(tx, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date: IN_FY_2026_27 }));
    expect(await next()).toBe(`${org.code}/2026-27/0001`);
    await expect(
      db.transaction(async (tx) => {
        await allocateSerial(tx, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date: IN_FY_2026_27 });
        throw new Error("the submission failed after numbering");
      }),
    ).rejects.toThrow(/failed after numbering/);
    expect(await next()).toBe(`${org.code}/2026-27/0002`);
  });

  it("runs on its own when handed a plain database handle, and refuses an empty prefix", async () => {
    const org = await newOrg("PLAIN");
    expect(await allocateSerial(db, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: org.code, date: IN_FY_2026_27 })).toBe(`${org.code}/2026-27/0001`);
    await expect(allocateSerial(db, { orgId: org.id, series: "PAYMENT_ADVICE", prefix: "  ", date: IN_FY_2026_27 })).rejects.toThrow(/prefix/);
  });

  it("numbers a Reimbursement in the series of its payment mode, with that series' prefix", async () => {
    const org = await newOrg("REIM");
    await db.insert(pa.paRequestTypes).values([
      { orgId: org.id, type: "PAYMENT_ADVICE", label: "Payment Advice", serialPrefix: org.code },
      { orgId: org.id, type: "CASH_VOUCHER", label: "Cash Voucher", serialPrefix: `CASH/${org.code}` },
      { orgId: org.id, type: "REIMBURSEMENT", label: "Staff Reimbursement", serialPrefix: org.code },
      { orgId: org.id, type: "REFUND", label: "Third Party Refund", serialPrefix: `REF/${org.code}` },
    ]);
    const go = (requestType: "PAYMENT_ADVICE" | "CASH_VOUCHER" | "REIMBURSEMENT" | "REFUND", paymentMode?: "NEFT" | "CASH") =>
      db.transaction((tx) => allocateRequestSerial(tx, { orgId: org.id, requestType, paymentMode, date: IN_FY_2026_27 }));
    expect(await go("PAYMENT_ADVICE", "NEFT")).toMatchObject({ serialNo: `${org.code}/2026-27/0001`, financialYear: "2026-27", series: "PAYMENT_ADVICE" });
    // An Online reimbursement shares the Payment Advice counter...
    expect((await go("REIMBURSEMENT", "NEFT")).serialNo).toBe(`${org.code}/2026-27/0002`);
    // ...a Cash reimbursement the Cash Voucher counter and prefix, so it can never clash with a Payment Advice number.
    expect((await go("REIMBURSEMENT", "CASH")).serialNo).toBe(`CASH/${org.code}/2026-27/0001`);
    expect((await go("CASH_VOUCHER", "CASH")).serialNo).toBe(`CASH/${org.code}/2026-27/0002`);
    expect((await go("REFUND")).serialNo).toBe(`REF/${org.code}/2026-27/0001`);
  });

  it("refuses to number for an organisation whose request types are not set up", async () => {
    const org = await newOrg("NOSET");
    await expect(db.transaction((tx) => allocateRequestSerial(tx, { orgId: org.id, requestType: "PAYMENT_ADVICE", paymentMode: "NEFT", date: IN_FY_2026_27 }))).rejects.toThrow(/Numbering is not set up/);
  });
});

describe.skipIf(skip)("Payment Desk audit trail (database)", () => {
  it("writes an entry that belongs to its organisation, with its actor and details", async () => {
    const org = await newOrg("AUD");
    await writeAudit(db, { orgId: org.id, action: "SUBMITTED", actor: "Priya Sharma", ip: "203.0.113.7", details: { serialNo: "X/1" } });
    const [row] = await db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, org.id), eq(pa.paAuditLog.action, "SUBMITTED")));
    expect(row).toMatchObject({ orgId: org.id, actor: "Priya Sharma", ipAddress: "203.0.113.7", details: { serialNo: "X/1" }, requestId: null, refundId: null, vendorRequestId: null, actorUserId: null });
  });

  it("an entry written inside a transaction rolls back with it", async () => {
    const org = await newOrg("AUDRB");
    await expect(
      db.transaction(async (tx) => {
        await writeAudit(tx, { orgId: org.id, action: "SENT_BACK", actor: "Finance" });
        throw new Error("change failed");
      }),
    ).rejects.toThrow(/change failed/);
    expect(await db.select().from(pa.paAuditLog).where(eq(pa.paAuditLog.orgId, org.id))).toHaveLength(0);
  });

  it("a blank actor is recorded as System; each organisation only ever sees its own entries", async () => {
    const a = await newOrg("AUDA");
    const b = await newOrg("AUDB");
    await writeAudit(db, { orgId: a.id, action: "EMAIL_SEND_FAILED", actor: "  " });
    await writeAudit(db, { orgId: b.id, action: "SUBMITTED", actor: "Someone" });
    const rowsA = await db.select().from(pa.paAuditLog).where(eq(pa.paAuditLog.orgId, a.id));
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0]).toMatchObject({ action: "EMAIL_SEND_FAILED", actor: "System" });
  });

  it("the best-effort writer never throws and never aborts the caller's transaction", async () => {
    const org = await newOrg("AUDSAFE");
    const log = console.error;
    console.error = () => undefined;
    try {
      await db.transaction(async (tx) => {
        await writeAudit(tx, { orgId: org.id, action: "BEFORE", actor: "A" });
        // An unknown organisation breaks the foreign key: the safe writer reports false and carries on.
        const written = await writeAuditSafe(tx, { orgId: "00000000-0000-4000-8000-000000000000", action: "BROKEN", actor: "A" });
        expect(written).toBe(false);
        expect(await writeAuditSafe(tx, { orgId: org.id, action: "AFTER", actor: "A" })).toBe(true);
      });
    } finally {
      console.error = log;
    }
    const actions = (await db.select().from(pa.paAuditLog).where(eq(pa.paAuditLog.orgId, org.id))).map((r) => r.action).sort();
    expect(actions).toEqual(["AFTER", "BEFORE"]);
  });
});
