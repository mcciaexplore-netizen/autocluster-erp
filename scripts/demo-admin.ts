/**
 * Demo data for Admin (Module 10, part 1): made-up spaces, tenants, agreements (one about to end), electricity arrangements, meter readings, last month's
 * rent bills (only when Accounts has filled in the rent bill settings), space-wise expenses, housekeeping and security bills and maintenance requests in
 * every state. Every name starts "Demo ...", every PAN and GSTIN is the made-up one, every email ends ".example", and no amount is a real one.
 *
 * Loaded ONLY by the demo loader (npm run demo:load, db:reset, db:seed), never by a db/manual file or a migration: a database that has only had the SQL
 * files (live, for one) holds none of this. On the shared Preview database it is added by `npm run demo:load` that Vedshri runs herself: first
 * `npm run demo:load -- --dry-run`, read what it WOULD add, then `-- --yes`.
 *
 * It follows scripts/demo-kit.ts: it adds only its own rows (found by name or number), never changes or deletes a row it did not make, never changes a
 * setting, and a second run adds nothing. It goes through the same writers the Admin screens use, so each row has its History line, except the maintenance
 * requests, which it inserts directly so that no bell notice is sent to the people in Admin (it would be sent to real people on Preview).
 * Rent bill drafts are the one thing that notifies (the usual "drafts waiting" notice to the people at Accounts): they are made only when the settings
 * are complete, and are skipped otherwise.
 */
import { and, eq, like, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { saveExpenseHead, addExpense } from "../db/admin-expense-writer";
import { admLog } from "../db/admin-common";
import { saveRequestListEntry } from "../db/admin-request-writer";
import { billSettingsOf, makeRentDrafts } from "../db/admin-rent-bill-writer";
import { setupElectricity, addMeterReading } from "../db/admin-rate-writer";
import { addAgreement, saveSpace, saveTenant } from "../db/admin-tenant-writer";
import { addVendorBill, saveBillService } from "../db/admin-vendor-bill-writer";
import { appUsers, vendors } from "../db/schema";
import { admAgreements, admBillServices, admSettings, admExpenseHeads, admExpenses, admMeterReadings, admRentBills, admRequestLists, admRequests, admSpaces, admTenants, admElectricityTerms, admVendorBills } from "../db/schema-admin";
import { LEVEL_DEMO_USERS } from "../db/demo-users";
import { monthOf, settingsProblem } from "../lib/admin/rent-bill";
import { requestNo } from "../lib/admin/requests";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const key = (k: string) => `admin:${k}`;
const ACTOR = "Demo Admin";
/** The demo vendors Purchase's own demo adds: the bills below are entered against them. */
const VENDOR_HK = "Demo Metro Packaging";
const VENDOR_SEC = "Demo Precision Tools";

/** The first day of the month `n` months before `today`. */
function monthsAgo(today: string, n: number): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 - n;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
const dayOf = (month: string, day: number) => `${month.slice(0, 8)}${String(day).padStart(2, "0")}`;

export async function loadAdminDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const today = todayInIndia();
  const [actor] = await db.select({ id: appUsers.id }).from(appUsers).where(sql`lower(${appUsers.fullName}) = lower(${ACTOR})`);
  if (!actor) return void kit.skip(key("all"), "Admin demo (spaces, tenants, agreements, expenses, bills, requests)", `the demo person "${ACTOR}" is not in this database`);
  const me = actor.id;
  const hodName = LEVEL_DEMO_USERS.find((u) => u.roles.includes("Level 4: HOD"))?.name ?? ACTOR;
  const [hod] = await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(sql`lower(${appUsers.fullName}) = lower(${hodName})`);

  const spaceId = async (name: string) => (await db.select({ id: admSpaces.id }).from(admSpaces).where(sql`lower(${admSpaces.name}) = lower(${name})`))[0]?.id ?? null;
  const tenantId = async (name: string) => (await db.select({ id: admTenants.id }).from(admTenants).where(sql`lower(${admTenants.name}) = lower(${name})`))[0]?.id ?? null;
  const agreementId = async (no: string) => (await db.select({ id: admAgreements.id }).from(admAgreements).where(eq(admAgreements.agreementNo, no)))[0]?.id ?? null;

  // ---- Spaces and tenants ----------------------------------------------------------------------------------------------------------
  const SPACES = [
    { name: "Demo Office 101", areaSqFt: "850", location: "First floor, east wing", notes: "Demo space" },
    { name: "Demo Office 102", areaSqFt: "600", location: "First floor, east wing", notes: "Demo space" },
    { name: "Demo Workshop Bay", areaSqFt: "2,400", location: "Ground floor", notes: "Demo space" },
  ];
  for (const s of SPACES) {
    await kit.piece(key(`space:${s.name}`), `Admin: space ${s.name}`, async () => !!(await spaceId(s.name)), async () => void (await saveSpace(db, me, { ...s, isActive: true })));
  }
  const TENANTS = [
    { name: "Demo Tenant Alpha Pvt Ltd", contactName: "Demo Contact A", phone: "98220 00001", email: "alpha@demo.example", pan: "AAAAA0000A", gstin: "27AAAAA0000A1Z5", address: "Demo address, Pune" },
    { name: "Demo Tenant Beta Works", contactName: "Demo Contact B", phone: "98220 00002", email: "beta@demo.example", pan: "", gstin: "", address: "Demo address, Pune" },
  ];
  for (const t of TENANTS) {
    await kit.piece(key(`tenant:${t.name}`), `Admin: tenant ${t.name}`, async () => !!(await tenantId(t.name)), async () => void (await saveTenant(db, me, t)));
  }

  // ---- Agreements, electricity, meter readings ---------------------------------------------------------------------------------------
  const AGREEMENTS = [
    { no: "DEMO-AGR-001", tenant: TENANTS[0].name, space: "Demo Office 101", startsOn: monthsAgo(today, 6), endsOn: addDays(today, 540), area: "850", rent: "25,000", electricity: { mode: "FIXED", monthlyAmount: "2,000", unitRate: "" } },
    { no: "DEMO-AGR-002", tenant: TENANTS[1].name, space: "Demo Workshop Bay", startsOn: monthsAgo(today, 3), endsOn: addDays(today, 270), area: "2,400", rent: "40,000", electricity: { mode: "METER", monthlyAmount: "", unitRate: "9.5" } },
    { no: "DEMO-AGR-003", tenant: TENANTS[1].name, space: "Demo Office 102", startsOn: monthsAgo(today, 11), endsOn: addDays(today, 25), area: "600", rent: "18,000", electricity: null },
  ] as const;
  for (const a of AGREEMENTS) {
    const k = key(`agreement:${a.no}`);
    await kit.piece(
      k,
      `Admin: agreement ${a.no} (${a.tenant}, ${a.space})`,
      async () => !!(await agreementId(a.no)),
      async () => {
        const tId = await tenantId(a.tenant);
        const sId = await spaceId(a.space);
        if (!tId || !sId) throw new Error(`${a.no}: the demo tenant or space is missing`);
        await addAgreement(db, me, { tenantId: tId, spaceId: sId, agreementNo: a.no, startsOn: a.startsOn, endsOn: a.endsOn, areaSqFt: a.area, monthlyRent: a.rent, fileId: null, notes: "Demo agreement" });
      },
      [key(`space:${a.space}`), key(`tenant:${a.tenant}`)],
    );
    if (!a.electricity) continue;
    const el = a.electricity;
    await kit.piece(
      key(`electricity:${a.no}`),
      `Admin: electricity for ${a.no} (${el.mode === "FIXED" ? "fixed amount a month" : "by the meter"})`,
      async () => {
        const id = await agreementId(a.no);
        return !!id && (await db.select({ id: admElectricityTerms.id }).from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, id))).length > 0;
      },
      async () => {
        const id = await agreementId(a.no);
        if (!id) throw new Error(`${a.no} is missing`);
        await setupElectricity(db, me, { agreementId: id, from: a.startsOn, mode: el.mode, monthlyAmount: el.monthlyAmount, unitRate: el.unitRate });
      },
      [k],
    );
  }
  const readings = [
    { read: monthsAgo(today, 3), value: "1000" },
    { read: monthsAgo(today, 2), value: "1180" },
    { read: monthsAgo(today, 1), value: "1395" },
  ];
  await kit.piece(
    key("readings:DEMO-AGR-002"),
    "Admin: three monthly meter readings for DEMO-AGR-002",
    async () => {
      const id = await agreementId("DEMO-AGR-002");
      return !!id && (await db.select({ id: admMeterReadings.id }).from(admMeterReadings).where(eq(admMeterReadings.agreementId, id))).length > 0;
    },
    async () => {
      const id = await agreementId("DEMO-AGR-002");
      if (!id) throw new Error("DEMO-AGR-002 is missing");
      for (const r of readings) await addMeterReading(db, me, { agreementId: id, readOn: r.read, reading: r.value, note: "Demo reading" });
    },
    [key("electricity:DEMO-AGR-002")],
  );

  // ---- Last month's rent bills: only when Accounts has filled in the rent bill settings (nothing here changes a setting) ----------------
  const billMonth = monthsAgo(today, 1);
  // Read only: getAdmSettings would make the settings row when it is missing, and a dry run (and a second run) must write nothing.
  const [settingsRow] = await db.select().from(admSettings).where(eq(admSettings.id, 1));
  const problem = settingsRow ? settingsProblem(billSettingsOf(settingsRow)) : "Accounts has not set the rent bill settings yet (Settings > Admin > Rent bills).";
  for (const no of ["DEMO-AGR-001", "DEMO-AGR-002"]) {
    if (problem) {
      kit.skip(key(`rentbill:${no}`), `Admin: rent bill draft of ${no} for ${billMonth.slice(0, 7)}`, problem);
      continue;
    }
    await kit.piece(
      key(`rentbill:${no}`),
      `Admin: rent bill draft of ${no} for ${billMonth.slice(0, 7)}`,
      async () => {
        const id = await agreementId(no);
        return !!id && (await db.select({ id: admRentBills.id }).from(admRentBills).where(and(eq(admRentBills.agreementId, id), eq(admRentBills.month, billMonth)))).length > 0;
      },
      async () => {
        const id = await agreementId(no);
        if (!id) throw new Error(`${no} is missing`);
        const r = await makeRentDrafts(db, me, { month: billMonth, agreementIds: [id] });
        if (!r.made.length) throw new Error(`${no}: no draft was made (${r.skipped[0]?.reason ?? "no reason given"})`);
      },
      [key(`agreement:${no}`)],
    );
  }

  // ---- Space-wise expenses ---------------------------------------------------------------------------------------------------------
  const HEADS = ["Demo Repairs", "Demo Cleaning material", "Demo Common electricity"];
  for (const h of HEADS) {
    await kit.piece(key(`head:${h}`), `Admin: expense head ${h}`, async () => (await db.select({ id: admExpenseHeads.id }).from(admExpenseHeads).where(sql`lower(${admExpenseHeads.name}) = lower(${h})`)).length > 0, async () => void (await saveExpenseHead(db, me, { name: h, isActive: true })));
  }
  const headId = async (name: string) => (await db.select({ id: admExpenseHeads.id }).from(admExpenseHeads).where(sql`lower(${admExpenseHeads.name}) = lower(${name})`))[0]?.id ?? null;
  const EXPENSES = [
    { n: 1, head: HEADS[0], space: "Demo Office 101", on: dayOf(monthsAgo(today, 2), 5), amount: "4,500", what: "repair of a door lock" },
    { n: 2, head: HEADS[1], space: null, on: dayOf(monthsAgo(today, 2), 12), amount: "2,150.50", what: "mops and cleaning liquid for the building" },
    { n: 3, head: HEADS[2], space: null, on: dayOf(monthsAgo(today, 1), 3), amount: "18,320", what: "electricity of the common area" },
    { n: 4, head: HEADS[0], space: "Demo Workshop Bay", on: dayOf(monthsAgo(today, 1), 15), amount: "9,800", what: "repair of the bay's rolling shutter" },
    { n: 5, head: HEADS[1], space: null, on: dayOf(monthOf(today), 1), amount: "1,980", what: "cleaning material for this month" },
  ];
  for (const e of EXPENSES) {
    const marker = `Demo expense ${e.n}:`;
    await kit.piece(
      key(`expense:${e.n}`),
      `Admin: expense ${e.n} (${e.head}${e.space ? `, ${e.space}` : ", whole building"}, ${e.amount})`,
      async () => (await db.select({ id: admExpenses.id }).from(admExpenses).where(like(admExpenses.narration, `${marker}%`))).length > 0,
      async () => {
        const h = await headId(e.head);
        const sp = e.space ? await spaceId(e.space) : null;
        if (!h || (e.space && !sp)) throw new Error(`expense ${e.n}: the demo head or space is missing`);
        await addExpense(db, me, { spaceId: sp, headId: h, spentOn: e.on, amount: e.amount, narration: `${marker} ${e.what}`, fileId: null }, today);
      },
      [key(`head:${e.head}`), ...(e.space ? [key(`space:${e.space}`)] : [])],
    );
  }

  // ---- Housekeeping and security bills (entered against Purchase's demo vendors) ---------------------------------------------------------
  const SERVICES = ["Demo Housekeeping", "Demo Security"];
  for (const sv of SERVICES) {
    await kit.piece(key(`service:${sv}`), `Admin: bill service ${sv}`, async () => (await db.select({ id: admBillServices.id }).from(admBillServices).where(sql`lower(${admBillServices.name}) = lower(${sv})`)).length > 0, async () => void (await saveBillService(db, me, { name: sv, isActive: true })));
  }
  const serviceId = async (name: string) => (await db.select({ id: admBillServices.id }).from(admBillServices).where(sql`lower(${admBillServices.name}) = lower(${name})`))[0]?.id ?? null;
  const vendorId = async (name: string) => (await db.select({ id: vendors.id }).from(vendors).where(sql`lower(${vendors.name}) = lower(${name})`))[0]?.id ?? null;
  const BILLS = [
    { no: "DEMO-HK-001", vendor: VENDOR_HK, service: SERVICES[0], month: monthsAgo(today, 2), amount: "42,000" },
    { no: "DEMO-HK-002", vendor: VENDOR_HK, service: SERVICES[0], month: monthsAgo(today, 1), amount: "42,000" },
    { no: "DEMO-SEC-001", vendor: VENDOR_SEC, service: SERVICES[1], month: monthsAgo(today, 1), amount: "55,500" },
  ];
  for (const b of BILLS) {
    const [v] = await db.select({ id: vendors.id }).from(vendors).where(sql`lower(${vendors.name}) = lower(${b.vendor})`);
    if (!v) {
      kit.skip(key(`vendorbill:${b.no}`), `Admin: vendor bill ${b.no}`, `the demo vendor "${b.vendor}" (Purchase's demo) is not in this database`);
      continue;
    }
    await kit.piece(
      key(`vendorbill:${b.no}`),
      `Admin: vendor bill ${b.no} (${b.vendor}, ${b.service}, ${b.month.slice(0, 7)}, ${b.amount})`,
      async () => (await db.select({ id: admVendorBills.id }).from(admVendorBills).where(eq(admVendorBills.billNo, b.no))).length > 0,
      async () => {
        const sv = await serviceId(b.service);
        const vd = await vendorId(b.vendor);
        if (!sv || !vd) throw new Error(`${b.no}: the demo service or vendor is missing`);
        await addVendorBill(db, me, { vendorId: vd, serviceId: sv, month: b.month, billNo: b.no, billDate: dayOf(b.month, 28), amount: b.amount, narration: "Demo bill", fileId: null, adviceNo: "" }, today);
      },
      [key(`service:${b.service}`)],
    );
  }

  // ---- Maintenance requests: two places, then one request in every state -----------------------------------------------------------------
  const PLACES = ["Demo Ground floor", "Demo First floor"];
  for (const p of PLACES) {
    await kit.piece(key(`place:${p}`), `Admin: request place ${p}`, async () => (await db.select({ id: admRequestLists.id }).from(admRequestLists).where(and(eq(admRequestLists.kind, "PLACE"), sql`lower(${admRequestLists.name}) = lower(${p})`))).length > 0, async () => void (await saveRequestListEntry(db, me, "PLACE", { name: p, isActive: true })));
  }
  const listId = async (kind: "CATEGORY" | "PLACE", name: string) => (await db.select({ id: admRequestLists.id }).from(admRequestLists).where(and(eq(admRequestLists.kind, kind), sql`lower(${admRequestLists.name}) = lower(${name})`)))[0]?.id ?? null;
  const REQUESTS = [
    { n: 1, status: "OPEN", category: "Electrical", place: PLACES[1], title: "Demo request: tube light flickers in the corridor", where: "near the east staircase" },
    { n: 2, status: "IN_PROGRESS", category: "Civil", place: PLACES[0], title: "Demo request: crack in the compound wall", where: "behind the workshop" },
    { n: 3, status: "DONE", category: "Building", place: PLACES[0], title: "Demo request: dripping tap in the pantry", where: "" },
    { n: 4, status: "CANCELLED", category: "Housekeeping", place: null, title: "Demo request: extra cleaning before the visit", where: "" },
  ] as const;
  for (const r of REQUESTS) {
    await kit.piece(
      key(`request:${r.n}`),
      `Admin: maintenance request "${r.title}" (${r.status})`,
      async () => (await db.select({ id: admRequests.id }).from(admRequests).where(eq(admRequests.title, r.title))).length > 0,
      async () => {
        const cat = await listId("CATEGORY", r.category);
        if (!cat) throw new Error(`the request category "${r.category}" is missing (the Admin requests SQL has not been applied)`);
        const place = r.place ? await listId("PLACE", r.place) : null;
        const raiser = hod ?? { id: me, name: ACTOR };
        await db.transaction(async (tx) => {
          const done = r.status === "DONE";
          const [row] = await tx
            .insert(admRequests)
            .values({
              categoryId: cat,
              placeId: place,
              whereText: r.where,
              title: r.title,
              description: "Demo details.",
              status: r.status,
              actionTaken: done ? "Demo: the washer was replaced." : r.status === "IN_PROGRESS" ? "Demo: the mason has been called." : "",
              doneOn: done ? today : null,
              raisedBy: raiser.id,
              raisedByName: raiser.name,
            })
            .returning({ id: admRequests.id, no: admRequests.no });
          await admLog(tx, { kind: "request", id: row.id }, "raised", `${raiser.name} raised request ${requestNo(row.no)}: ${r.title}.`, raiser.id);
          if (r.status === "IN_PROGRESS") await admLog(tx, { kind: "request", id: row.id }, "updated", `${requestNo(row.no)} changed from Open to In progress. Action taken: Demo: the mason has been called.`, me);
          if (done) await admLog(tx, { kind: "request", id: row.id }, "done", `${requestNo(row.no)} changed from Open to Done. Action taken: Demo: the washer was replaced. Done on ${today}.`, me);
          if (r.status === "CANCELLED") await admLog(tx, { kind: "request", id: row.id }, "cancelled", `${requestNo(row.no)} changed from Open to Cancelled.`, me, "Demo: the visit was put off");
        });
      },
      [],
    );
  }
  log(kit.summary("Admin demo", from));
}
