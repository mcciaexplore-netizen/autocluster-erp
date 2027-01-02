/**
 * The monthly rent bills of Admin (Module 10, stage A3). "Make this month's drafts" makes, for each agreement that runs in the month, ONE draft tax
 * invoice in Invoicing (no quotation, no sales order): a rent line, and an electricity line when the agreement has an arrangement. The person presses the
 * button; nothing runs by itself. A second press makes no duplicate (one bill per agreement and month), and a month whose draft was discarded or whose
 * invoice was cancelled can be made again. Accounts (Level 11) raise the drafts in Invoicing as usual.
 *
 * Built on an agreement of a party, the settings it is handed and a tag name, so a second kind of party (an incubatee) uses the same functions.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { anchorDay, billMoney, buildRentBill, electricityOf, isMonthStart, monthLabel, monthOf, rentNarration, settingsProblem, type BillAgreement, type BillSettings, type MeterSpan, type RaisedMeter } from "../lib/admin/rent-bill";
import { formatDate } from "../lib/format";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { admLog, getAdmSettings, needReason } from "./admin-common";
import { noticeRentDraftsWaiting } from "./admin-bill-notices";
import { partyIs, type BillParty } from "./admin-party";
import { ensureTenantCompany, TENANT_TAG } from "./admin-party-company";
import { rentBillBuyer } from "./admin-rent-bill-guard";
import { getInvoiceSettings, invLog } from "./invoicing-common";
import { DOC_ENTITY, docForm, lockDoc } from "./invoicing-doc-writer";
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
  // The bills already raised, with the meter readings each started and ended on: the next bill starts where the last raised one ended (Issue #165).
  const raised = await tx
    .select({ month: admRentBills.month, fromReading: admRentBills.meterFromReading, fromOn: admRentBills.meterFromOn, toReading: admRentBills.meterToReading, toOn: admRentBills.meterToOn })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .where(and(eq(admRentBills.agreementId, agreementId), eq(invoiceDocs.status, "RAISED"), isNotNull(admRentBills.meterFromReading), isNotNull(admRentBills.meterFromOn), isNotNull(admRentBills.meterToReading), isNotNull(admRentBills.meterToOn)));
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
      raisedMeters: raised.map((r): RaisedMeter => ({ month: r.month, fromReading: r.fromReading as string, fromOn: r.fromOn as string, toReading: r.toReading as string, toOn: r.toOn as string })),
    },
  };
}

/** The four columns a bill keeps its meter readings in (all empty when the bill has no meter electricity). */
export const meterColumns = (m: MeterSpan | null) => ({ meterFromReading: m?.fromReading ?? null, meterFromOn: m?.fromOn ?? null, meterToReading: m?.toReading ?? null, meterToOn: m?.toOn ?? null });

const sameMeter = (row: { meterFromReading: string | null; meterFromOn: string | null; meterToReading: string | null; meterToOn: string | null }, m: MeterSpan | null): boolean =>
  m == null
    ? row.meterFromReading == null && row.meterToReading == null
    : row.meterFromReading != null && row.meterToReading != null && Number(row.meterFromReading) === Number(m.fromReading) && row.meterFromOn === m.fromOn && Number(row.meterToReading) === Number(m.toReading) && row.meterToOn === m.toOn;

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
  /** How many notices to people at Accounts were stored for the drafts made (0 when nobody could be told). */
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
    // Every tenant, Ended ones too: an agreement is billed for each month it ran, up to and including its end month (anchorDay below decides which months).
    .where(partyIs(opts.party ?? "TENANT"))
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
  // Accounts are told every time a press makes a new draft; `told` is how many notices were really stored (0 = nobody was told).
  if (run.made.length) run.told = await noticeRentDraftsWaiting(db, opts.month, run.made.map((m) => m.docId));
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
    ...meterColumns(bill.meter),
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
      .set({ electricityPending: false, electricityPaise: e.kind === "line" ? e.paise : 0, notes: rebuilt.ok ? rebuilt.bill.warnings.join("\n") : b.notes, ...meterColumns(e.kind === "line" ? (e.meter ?? null) : null) })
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
    await tx.update(admRentBills).set({ electricityPending: false, notes: kept, ...meterColumns(null) }).where(eq(admRentBills.id, b.id));
    await admLog(tx, { kind: "agreement", id: b.agreementId }, "rent bill", `The electricity of ${monthLabel(b.month)} was left out of the draft rent bill.`, userId, why);
  });
}

/** What Refresh did to a draft: the changes made (plain words, also written on the narration) and what it left alone and why. */
export interface RefreshResult {
  changes: string[];
  kept: string[];
}

/**
 * Brings a rent bill draft up to date, as a person asks for it. Only a draft that is not raised: a raised bill never changes (a wrong one is cancelled in
 * Invoicing and the month made again). Two things are worked out again:
 *  - the electricity line, from the meter readings on file now (the rule in lib/admin/rent-bill.ts); an electricity line that was left out on purpose, with
 *    its reason on the narration, is not put back, and an amount a person typed over the line is replaced;
 *  - the buyer's GST number, "registered" flag and state, from the company as it is now (nothing else typed on the draft is touched).
 * What changed is written on the narration with the date, and in History.
 */
export async function refreshRentBill(db: DB, billId: string, userId: string, today: string = todayInIndia()): Promise<RefreshResult> {
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(admRentBills).where(eq(admRentBills.id, billId)).for("update");
    if (!b) throw new UserFacingError("This rent bill could not be found.");
    const doc = await lockDoc(tx, b.docId);
    if (doc.status !== "DRAFT") throw new UserFacingError("This bill is already raised or cancelled. A raised bill never changes: if it is wrong, cancel it in Invoicing and make the month again.");
    const found = await loadBillable(tx, b.agreementId);
    if (!found) throw new UserFacingError("The agreement of this bill could not be found.");
    const settings = billSettingsOf(await getAdmSettings(tx));
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, doc.id)).orderBy(asc(invoiceDocLines.lineNo));
    const form = docForm(doc, rows);
    const label = monthLabel(b.month);
    const changes: string[] = [];
    const kept: string[] = [];

    // The buyer's GST details, from the company as it is now.
    const buyer = await rentBillBuyer(tx, doc.id, form.billTo, form.shipTo, { refresh: true });
    if (buyer) changes.push("the buyer's GST number, registration and state were taken from the company as it is now");

    // The electricity.
    const e = electricityOf(b.month, found.data, settings);
    const at = form.lines.findIndex((l) => l.description.trim().startsWith(`Electricity charges for ${label}`));
    const leftOut = at < 0 && !b.electricityPending && doc.notes.includes(`Electricity for ${label} is not on this bill`);
    let lines = form.lines;
    let electricityPaise = Number(b.electricityPaise);
    let pending = b.electricityPending;
    if (leftOut) {
      kept.push(`The electricity of ${label} was left out on purpose (the reason is on the narration), so it was not put back.`);
    } else if (e.kind === "problem") {
      throw new UserFacingError(e.reason);
    } else if (e.kind === "line") {
      if (at >= 0) {
        const old = lines[at];
        const next = { ...e.line, hsnSac: e.line.hsnSac || old.hsnSac };
        if (old.description !== next.description || Number(old.unitPrice) !== Number(next.unitPrice) || Number(old.gstPct) !== Number(next.gstPct)) {
          lines = lines.map((l, i) => (i === at ? { ...l, ...next } : l));
          changes.push(`the electricity of ${label} was worked out again from the meter readings (${billMoney(electricityPaise)} before, ${billMoney(e.paise)} now)`);
        } else kept.push(`The electricity of ${label} is already what the meter readings give.`);
      } else {
        lines = [...lines, e.line];
        changes.push(`the electricity of ${label} was added from the meter readings (${billMoney(e.paise)})`);
      }
      electricityPaise = e.paise;
      pending = false;
    } else if (e.kind === "pending") {
      kept.push(e.message);
    } else if (at < 0) {
      kept.push(`There is no electricity to bill for ${label}.`);
    }

    // The readings the bill is now made from (left as they are while the electricity still waits for a reading).
    const meterNow: MeterSpan | null | undefined = leftOut ? null : e.kind === "line" ? (e.meter ?? null) : e.kind === "none" && at < 0 ? null : undefined;
    if (meterNow !== undefined && !sameMeter(b, meterNow)) await tx.update(admRentBills).set(meterColumns(meterNow)).where(eq(admRentBills.id, b.id));
    if (!changes.length) return { changes, kept };
    const add = ` Refreshed on ${formatDate(today)}: ${changes.join("; ")}.`;
    const notes = `${doc.notes.trim().slice(0, Math.max(0, 500 - add.length))}${add}`.trim();
    await replaceDraftLines(tx, doc.id, lines, notes, today, buyer ?? undefined);
    // What to look at on the bill, worked out again; the settled "no usable reading" warning stays settled when the electricity was left out.
    const rebuilt = buildRentBill(b.month, found.data, settings);
    const warnings = rebuilt.ok ? rebuilt.bill.warnings.filter((w) => !(leftOut && e.kind === "pending" && w === e.message)) : b.notes.split("\n").filter(Boolean);
    await tx.update(admRentBills).set({ electricityPaise, electricityPending: pending, notes: warnings.join("\n") }).where(eq(admRentBills.id, b.id));
    await invLog(tx, { type: DOC_ENTITY, id: doc.id }, "refreshed", `Admin refreshed this rent bill: ${changes.join("; ")}.`);
    await admLog(tx, { kind: "agreement", id: b.agreementId }, "rent bill", `The draft rent bill for ${label} was refreshed: ${changes.join("; ")}.`, userId);
    return { changes, kept };
  });
}
