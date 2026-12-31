/**
 * The monthly rent bills of Admin (Module 10, stage A3). "Make this month's drafts" makes, for each agreement that runs in the month, ONE draft tax
 * invoice in Invoicing (no quotation, no sales order): a rent line, and an electricity line when the agreement has an arrangement. The person presses the
 * button; nothing runs by itself. A second press makes no duplicate (one bill per agreement and month), and a month whose draft was discarded or whose
 * invoice was cancelled can be made again. Accounts (Level 11) raise the drafts in Invoicing as usual.
 *
 * Built on an agreement of a party, the settings it is handed and a tag name, so a second kind of party (an incubatee) uses the same functions.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq } from "drizzle-orm";
import { anchorDay, buildRentBill, electricityOf, isMonthStart, monthLabel, monthOf, rentNarration, settingsProblem, type BillAgreement, type BillSettings } from "../lib/admin/rent-bill";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { admLog, getAdmSettings, needReason } from "./admin-common";
import { noticeRentDraftsWaiting } from "./admin-bill-notices";
import { partyIs, type BillParty } from "./admin-party";
import { ensureTenantCompany, TENANT_TAG } from "./admin-party-company";
import { getInvoiceSettings } from "./invoicing-common";
import { docForm, lockDoc } from "./invoicing-doc-writer";
import { replaceDraftLines, startStandaloneDraft } from "./invoicing-standalone-writer";
import { UserFacingError } from "./quote-writer";
import { invoiceDocLines, invoiceDocs } from "./schema";
import { admAgreementPeriods, admAgreements, admElectricityTerms, admMeterReadings, admRentBills, admSpaces, admTenants, type AdmSettings } from "./schema-admin";

/** What a bill needs from Settings > Admin > Rent bills. */
export function billSettingsOf(s: AdmSettings): BillSettings {
  return {
    deptCode: s.billDeptCode,
    placeOfSupplyCode: s.billPlaceOfSupply,
    rentHsnSac: s.rentHsnSac,
    rentGstPct: s.rentGstPct == null ? null : String(Number(s.rentGstPct)),
    electricityHsnSac: s.electricityHsnSac,
    electricityGstPct: s.electricityGstPct == null ? null : String(Number(s.electricityGstPct)),
    creditDays: s.billCreditDays,
  };
}

export interface BillableAgreement {
  agreementId: string;
  tenantId: string;
  tenant: string;
  space: string;
  data: BillAgreement;
}

/** An agreement with its rent periods, electricity arrangements and meter readings, ready for the bill. */
export async function loadBillable(tx: DB | Tx, agreementId: string): Promise<BillableAgreement | null> {
  const [r] = await tx
    .select({ a: admAgreements, tenantId: admTenants.id, tenant: admTenants.name, space: admSpaces.name })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(eq(admAgreements.id, agreementId));
  if (!r) return null;
  // One after the other: inside a transaction the queries share one connection.
  const periods = await tx.select().from(admAgreementPeriods).where(eq(admAgreementPeriods.agreementId, agreementId)).orderBy(asc(admAgreementPeriods.fromDate));
  const terms = await tx.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementId)).orderBy(asc(admElectricityTerms.fromDate));
  const readings = await tx.select().from(admMeterReadings).where(eq(admMeterReadings.agreementId, agreementId)).orderBy(asc(admMeterReadings.readOn));
  return {
    agreementId,
    tenantId: r.tenantId,
    tenant: r.tenant,
    space: r.space,
    data: {
      agreementNo: r.a.agreementNo,
      spaceName: r.space,
      startsOn: r.a.startsOn,
      endsOn: r.a.endsOn,
      status: r.a.status,
      endedOn: r.a.endedOn,
      periods: periods.map((p) => ({ fromDate: p.fromDate, toDate: p.toDate, monthlyRentPaise: p.monthlyRentPaise })),
      terms: terms.map((t) => ({ fromDate: t.fromDate, toDate: t.toDate, mode: t.mode as "FIXED" | "METER", fixedMonthlyPaise: t.fixedMonthlyPaise, unitRatePaise: t.unitRatePaise })),
      readings: readings.map((x) => ({ id: x.id, readOn: x.readOn, reading: x.reading, note: x.note, byName: x.byName })),
    },
  };
}

export interface MadeDraft {
  agreementId: string;
  tenant: string;
  space: string;
  docId: string;
  warnings: string[];
  electricityPending: boolean;
}
export interface SkippedDraft {
  agreementId: string;
  tenant: string;
  space: string;
  reason: string;
}
export interface DraftRun {
  month: string;
  made: MadeDraft[];
  skipped: SkippedDraft[];
  /** People at Accounts who were told that drafts are waiting. */
  told: number;
}

export interface MakeDraftsOptions {
  /** The first day of the month. */
  month: string;
  /** Only these agreements (default: every agreement that runs in the month). */
  agreementIds?: string[];
  /** Whose bills: Admin's own tenants (the default) or the incubatees, who are billed by Incubation under its own settings. */
  party?: BillParty;
  /** The label of the company made from a party on its first bill. */
  tagName?: string;
  /** The settings the bills are made under (default: Settings > Admin > Rent bills). */
  settings?: BillSettings;
}

/** Makes the month's rent bill drafts. Each agreement is its own transaction, so one that cannot be billed (and is told why) never stops the others. */
export async function makeRentDrafts(db: DB, userId: string, opts: MakeDraftsOptions, today: string = todayInIndia()): Promise<DraftRun> {
  if (!isMonthStart(opts.month)) throw new UserFacingError("Please choose a month.");
  if (opts.month > monthOf(today)) throw new UserFacingError("Rent bills are made for this month or an earlier one, not for a month that has not started.");
  const settings = opts.settings ?? billSettingsOf(await getAdmSettings(db));
  const bad = settingsProblem(settings);
  if (bad) throw new UserFacingError(bad);
  const tag = opts.tagName ?? TENANT_TAG;
  const inv = await getInvoiceSettings(db);
  const wanted = opts.agreementIds ? new Set(opts.agreementIds) : null;
  const all = await db
    .select({ id: admAgreements.id, tenant: admTenants.name, space: admSpaces.name })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(and(eq(admTenants.status, "ACTIVE"), partyIs(opts.party ?? "TENANT")))
    .orderBy(asc(admTenants.name), asc(admSpaces.name));
  const run: DraftRun = { month: opts.month, made: [], skipped: [], told: 0 };
  for (const a of all) {
    if (wanted && !wanted.has(a.id)) continue;
    try {
      const out = await db.transaction(async (tx) => {
        // One bill per agreement and month: the agreement is locked while this runs, so two presses at once make one draft.
        await tx.select({ id: admAgreements.id }).from(admAgreements).where(eq(admAgreements.id, a.id)).for("update");
        const found = await loadBillable(tx, a.id);
        if (!found) return { skip: "The agreement could not be found." };
        if (!anchorDay(found.data, opts.month)) return null; // not running in the month: nothing to say
        return await makeOne(tx, found, opts.month, settings, tag, inv.defaultNotes, userId, today);
      });
      if (out === null) continue;
      if ("skip" in out) run.skipped.push({ agreementId: a.id, tenant: a.tenant, space: a.space, reason: out.skip });
      else run.made.push({ agreementId: a.id, tenant: a.tenant, space: a.space, ...out.made });
    } catch (e) {
      if (e instanceof UserFacingError) run.skipped.push({ agreementId: a.id, tenant: a.tenant, space: a.space, reason: e.message });
      else throw e;
    }
  }
  if (run.made.length) run.told = await noticeRentDraftsWaiting(db, opts.month);
  return run;
}

async function makeOne(
  tx: Tx,
  found: BillableAgreement,
  month: string,
  settings: BillSettings,
  tag: string,
  usualNotes: string,
  userId: string,
  today: string,
): Promise<{ skip: string } | { made: Omit<MadeDraft, "agreementId" | "tenant" | "space"> }> {
  const built = buildRentBill(month, found.data, settings);
  if (!built.ok) return { skip: built.reason };
  const [old] = await tx
    .select({ id: admRentBills.id, status: invoiceDocs.status })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .where(and(eq(admRentBills.agreementId, found.agreementId), eq(admRentBills.month, month)));
  if (old && old.status !== "CANCELLED") return { skip: old.status === "RAISED" ? `A rent bill for ${monthLabel(month)} is already raised.` : `A draft for ${monthLabel(month)} is already made.` };
  const company = await ensureTenantCompany(tx, found.tenantId, tag, userId);
  const bill = built.bill;
  const draft = await startStandaloneDraft(
    tx,
    {
      companyId: company.id,
      deptCode: settings.deptCode as string,
      placeOfSupplyCode: settings.placeOfSupplyCode as string,
      lines: bill.lines,
      notes: rentNarration(month, usualNotes),
      internalRef: found.data.agreementNo,
      creditDays: settings.creditDays,
      what: `a rent bill for ${monthLabel(month)} (${found.tenant}, ${found.space})`,
    },
    userId,
    today,
  );
  // A cancelled invoice keeps its row until a new draft takes its place.
  if (old) await tx.delete(admRentBills).where(eq(admRentBills.id, old.id));
  await tx.insert(admRentBills).values({
    agreementId: found.agreementId,
    month,
    docId: draft.id,
    rentPaise: bill.rentPaise,
    electricityPaise: bill.electricityPaise,
    electricityPending: bill.electricityPending,
    notes: bill.warnings.join("\n"),
    createdBy: userId,
  });
  await admLog(tx, { kind: "agreement", id: found.agreementId }, "rent bill", `A draft rent bill for ${monthLabel(month)} was made in Invoicing.${bill.electricityPending ? " It waits for the electricity." : ""}`, userId);
  return { made: { docId: draft.id, warnings: bill.warnings, electricityPending: bill.electricityPending } };
}

async function lockBill(tx: Tx, billId: string) {
  const [b] = await tx.select().from(admRentBills).where(eq(admRentBills.id, billId)).for("update");
  if (!b) throw new UserFacingError("This rent bill could not be found.");
  const doc = await lockDoc(tx, b.docId);
  if (doc.status !== "DRAFT") throw new UserFacingError("This bill is already raised or cancelled, so it can no longer be changed here.");
  if (!b.electricityPending) throw new UserFacingError("This bill is not waiting for its electricity.");
  return { b, doc };
}

/** The meter reading the month needed is in now: the electricity line is worked out and added to the draft, and the hold ends. */
export async function addElectricityToBill(db: DB, billId: string, userId: string, today: string = todayInIndia()): Promise<void> {
  await db.transaction(async (tx) => {
    const { b, doc } = await lockBill(tx, billId);
    const found = await loadBillable(tx, b.agreementId);
    if (!found) throw new UserFacingError("The agreement of this bill could not be found.");
    const settings = billSettingsOf(await getAdmSettings(tx));
    const e = electricityOf(b.month, found.data, settings);
    if (e.kind === "problem") throw new UserFacingError(e.reason);
    if (e.kind === "pending") throw new UserFacingError(e.message);
    // What to look at on the bill, worked out again now that the electricity is known (the "no reading" warning is gone).
    const rebuilt = buildRentBill(b.month, found.data, settings);
    if (e.kind === "line") {
      const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, doc.id)).orderBy(asc(invoiceDocLines.lineNo));
      await replaceDraftLines(tx, doc.id, [...docForm(doc, rows).lines, e.line], null, today);
    }
    await tx
      .update(admRentBills)
      .set({ electricityPending: false, electricityPaise: e.kind === "line" ? e.paise : 0, notes: rebuilt.ok ? rebuilt.bill.warnings.join("\n") : b.notes })
      .where(eq(admRentBills.id, b.id));
    await admLog(tx, { kind: "agreement", id: b.agreementId }, "rent bill", `The electricity of ${monthLabel(b.month)} was added to the draft rent bill.`, userId);
  });
}

/** The electricity of the month is left out of the draft, with a reason written on the narration; the hold ends. */
export async function leaveElectricityOut(db: DB, billId: string, reason: string, userId: string, today: string = todayInIndia()): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const { b, doc } = await lockBill(tx, billId);
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, doc.id)).orderBy(asc(invoiceDocLines.lineNo));
    const add = ` Electricity for ${monthLabel(b.month)} is not on this bill: ${why}`;
    const notes = `${doc.notes.trim().slice(0, Math.max(0, 500 - add.length))}${add}`.trim();
    await replaceDraftLines(tx, doc.id, docForm(doc, rows).lines, notes, today);
    // The "no usable reading" warning is settled; the other warnings of the bill stay.
    const found = await loadBillable(tx, b.agreementId);
    const e = found ? electricityOf(b.month, found.data, billSettingsOf(await getAdmSettings(tx))) : null;
    const kept = b.notes.split("\n").filter((l) => !(e && e.kind === "pending" && l === e.message)).join("\n");
    await tx.update(admRentBills).set({ electricityPending: false, notes: kept }).where(eq(admRentBills.id, b.id));
    await admLog(tx, { kind: "agreement", id: b.agreementId }, "rent bill", `The electricity of ${monthLabel(b.month)} was left out of the draft rent bill.`, userId, why);
  });
}
