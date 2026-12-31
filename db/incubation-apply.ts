/**
 * From the enquiry to joining (Incubation, Module 10): the start-ups that ask to join, the jury and its rounds, joining as an incubatee, and the
 * registration fee. A start-up joins only after a jury selected it. Nothing is deleted. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { ADM_LIMIT, isIsoDay } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { MONEY_MODES, ROUND_RESULT, type RoundResult } from "../lib/incubation/rules";
import { parseRupees } from "../lib/money-input";
import { withReason } from "../lib/reason";
import { todayInIndia } from "../lib/tickets";
import { getAdmSettings, needReason } from "./admin-common";
import { ensureTenantCompany } from "./admin-party-company";
import type { DB, Tx } from "./client";
import { getIncSettings, incBillSettings, incLog, mustIncubation, type IncUser } from "./incubation-common";
import { INCUBATEE_TAG, saveIncubatee, type IncubateeInput } from "./incubation-writer";
import { getInvoiceSettings } from "./invoicing-common";
import { startStandaloneDraft } from "./invoicing-standalone-writer";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { admTenants } from "./schema-admin";
import { incApplicants, incFees, incPeople, incRoundApplicants, incRoundJury, incRounds, type IncApplicant } from "./schema-incubation-more";
import { words } from "./training-common";
import { liveInvoice } from "./training-invoice";

const day = (v: string, what: string, past = false): string => {
  if (!isIsoDay(v)) throw new UserFacingError(`Please choose ${what}.`);
  if (past && v > todayInIndia()) throw new UserFacingError("The day cannot be in the future.");
  return v;
};
const rs = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---- Start-ups that ask to join -------------------------------------------------------------------------------------------------------

export interface ApplicantInput { name: string; contactName: string; phone: string; email: string; founders: string; sector: string; stage: string; about: string; askedOn: string }

async function lockApplicant(tx: Tx, id: string): Promise<IncApplicant> {
  const [a] = await tx.select().from(incApplicants).where(eq(incApplicants.id, id)).for("update");
  if (!a) throw new UserFacingError("This start-up could not be found.");
  return a;
}

export async function saveApplicant(db: DB, me: IncUser, id: string | null, v: ApplicantInput): Promise<string> {
  mustIncubation(me, "incubation.manage");
  const set = {
    name: words(v.name, 120, "the name of the start-up"), contactName: words(v.contactName, ADM_LIMIT.short, "the contact person", false), phone: words(v.phone, 40, "the phone number", false), email: words(v.email, 120, "the email", false),
    founders: words(v.founders, ADM_LIMIT.short, "the founders", false), sector: words(v.sector, 120, "the sector", false), stage: words(v.stage, 60, "the stage", false), about: words(v.about, ADM_LIMIT.text, "what they do", false), askedOn: day(v.askedOn, "the day they asked", true),
  };
  if (!set.phone && !set.email) throw new UserFacingError("Please write a phone number or an email, so they can be reached.");
  return db.transaction(async (tx) => {
    if (!id) {
      const [a] = await tx.insert(incApplicants).values({ ...set, createdBy: me.id }).returning({ id: incApplicants.id });
      await incLog(tx, a.id, "enquiry", `${set.name} asked to join on ${formatDate(set.askedOn)}.`, me.id);
      return a.id;
    }
    const cur = await lockApplicant(tx, id);
    if (cur.status === "JOINED") throw new UserFacingError("They have joined, so their details are changed on the incubatee.");
    if ((Object.keys(set) as (keyof typeof set)[]).every((k) => cur[k] === set[k])) return id;
    await tx.update(incApplicants).set({ ...set, updatedAt: new Date() }).where(eq(incApplicants.id, id));
    await incLog(tx, id, "changed", "Details changed.", me.id);
    return id;
  });
}

/** They do not want to join any more, or (back) they ask again. */
export async function withdrawApplicant(db: DB, me: IncUser, id: string, back: boolean, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const a = await lockApplicant(tx, id);
    if (a.status === "JOINED") throw new UserFacingError("They have already joined.");
    if (back ? a.status !== "WITHDRAWN" && a.status !== "REJECTED" : a.status === "WITHDRAWN") throw new UserFacingError(back ? "They are still being looked at." : "They already withdrew.");
    if (!back) {
      const [r] = await tx.select({ d: incRounds.onDay }).from(incRoundApplicants).innerJoin(incRounds, eq(incRounds.id, incRoundApplicants.roundId)).where(and(eq(incRoundApplicants.applicantId, id), eq(incRounds.status, "PLANNED"), isNull(incRoundApplicants.result)));
      if (r) throw new UserFacingError(`They are on the jury round of ${formatDate(r.d)}. Take them off that round first.`);
    }
    await tx.update(incApplicants).set({ status: back ? "ENQUIRY" : "WITHDRAWN", closeReason: back ? "" : why, updatedAt: new Date() }).where(eq(incApplicants.id, id));
    await incLog(tx, id, back ? "asked again" : "withdrew", withReason(back ? "Looked at again." : "Withdrew.", why), me.id);
  });
}

// ---- The jury -------------------------------------------------------------------------------------------------------------------------

export interface RoundInput { onDay: string; atTime: string; venue: string; notes: string; juryIds: number[]; applicantIds: string[] }

async function lockRound(tx: Tx, id: string) {
  const [r] = await tx.select().from(incRounds).where(eq(incRounds.id, id)).for("update");
  if (!r) throw new UserFacingError("This jury round could not be found.");
  return r;
}

export async function saveRound(db: DB, me: IncUser, id: string | null, v: RoundInput): Promise<string> {
  mustIncubation(me, "incubation.manage");
  if (v.atTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.atTime)) throw new UserFacingError("Please check the time.");
  const set = { onDay: day(v.onDay, "the day of the round"), atTime: v.atTime, venue: words(v.venue, 200, "the venue"), notes: words(v.notes, 2000, "the notes", false) };
  const jury = [...new Set(v.juryIds)];
  const applicants = [...new Set(v.applicantIds)];
  if (!jury.length) throw new UserFacingError("Please choose at least one jury member.");
  if (!applicants.length) throw new UserFacingError("Please choose at least one start-up.");
  return db.transaction(async (tx) => {
    const cur = id ? await lockRound(tx, id) : null;
    if (cur && cur.status !== "PLANNED") throw new UserFacingError("This round is over, so it cannot be changed.");
    const [hadJury, had] = id ? [await tx.select().from(incRoundJury).where(eq(incRoundJury.roundId, id)), await tx.select().from(incRoundApplicants).where(eq(incRoundApplicants.roundId, id))] : [[], []];
    const people = await tx.select().from(incPeople).where(and(inArray(incPeople.id, jury), eq(incPeople.kind, "JURY")));
    if (people.length !== jury.length || people.some((p) => !p.isActive && !hadJury.some((h) => h.personId === p.id))) throw new UserFacingError("Please choose the jury from the list.");
    // Locked in one order, so two rounds planned at once cannot both take the same start-up.
    const rows = await tx.select().from(incApplicants).where(inArray(incApplicants.id, applicants)).orderBy(incApplicants.id).for("update");
    if (rows.length !== applicants.length) throw new UserFacingError("Please choose the start-ups from the list.");
    if (had.some((h) => h.result && !applicants.includes(h.applicantId))) throw new UserFacingError("The jury has already decided on a start-up you took off this round.");
    for (const a of rows) {
      if (had.some((h) => h.applicantId === a.id)) continue;
      if (a.status !== "ENQUIRY") throw new UserFacingError(`${a.name} is not waiting for a jury.`);
      const [other] = await tx.select({ d: incRounds.onDay }).from(incRoundApplicants).innerJoin(incRounds, eq(incRounds.id, incRoundApplicants.roundId)).where(and(eq(incRoundApplicants.applicantId, a.id), eq(incRounds.status, "PLANNED"), isNull(incRoundApplicants.result)));
      if (other) throw new UserFacingError(`${a.name} is already on the round of ${formatDate(other.d)}.`);
    }
    const roundId = id ?? (await tx.insert(incRounds).values({ ...set, createdBy: me.id }).returning({ id: incRounds.id }))[0].id;
    if (id) await tx.update(incRounds).set({ ...set, updatedAt: new Date() }).where(eq(incRounds.id, id));
    await tx.delete(incRoundJury).where(eq(incRoundJury.roundId, roundId));
    await tx.insert(incRoundJury).values(jury.map((personId) => ({ roundId, personId, present: hadJury.find((h) => h.personId === personId)?.present ?? true })));
    const off = had.filter((h) => !applicants.includes(h.applicantId)).map((h) => h.applicantId);
    if (off.length) await tx.delete(incRoundApplicants).where(and(eq(incRoundApplicants.roundId, roundId), inArray(incRoundApplicants.applicantId, off)));
    for (const a of off) await incLog(tx, a, "jury", `Taken off the jury round of ${formatDate(cur!.onDay)}.`, me.id);
    const added = applicants.filter((a) => !had.some((h) => h.applicantId === a));
    if (added.length) await tx.insert(incRoundApplicants).values(added.map((applicantId) => ({ roundId, applicantId })));
    const when = `${formatDate(set.onDay)}${set.atTime ? ` at ${set.atTime}` : ""}, ${set.venue}`;
    for (const a of added) await incLog(tx, a, "jury", `To meet the jury on ${when}.`, me.id);
    await incLog(tx, roundId, id ? "changed" : "planned", `Jury round ${id ? "changed" : "planned"}: ${when}. Jury: ${people.map((p) => p.name).join(", ")}. Start-ups: ${rows.map((a) => a.name).join(", ")}.`, me.id);
    if (id && off.length) await closeRoundIfDone(tx, roundId);
    return roundId;
  });
}

async function closeRoundIfDone(tx: Tx, roundId: string) {
  const open = await tx.select({ a: incRoundApplicants.applicantId }).from(incRoundApplicants).where(and(eq(incRoundApplicants.roundId, roundId), isNull(incRoundApplicants.result)));
  if (!open.length) await tx.update(incRounds).set({ status: "HELD", updatedAt: new Date() }).where(eq(incRounds.id, roundId));
}

export async function cancelRound(db: DB, me: IncUser, id: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const r = await lockRound(tx, id);
    if (r.status !== "PLANNED") throw new UserFacingError("This round is over.");
    const rows = await tx.select().from(incRoundApplicants).where(eq(incRoundApplicants.roundId, id));
    if (rows.some((x) => x.result)) throw new UserFacingError("The jury has already decided on a start-up in this round, so it cannot be cancelled.");
    await tx.update(incRounds).set({ status: "CANCELLED", cancelReason: why, updatedAt: new Date() }).where(eq(incRounds.id, id));
    for (const x of rows) await incLog(tx, x.applicantId, "jury", withReason(`The jury round of ${formatDate(r.onDay)} was cancelled.`, why), me.id);
    await incLog(tx, id, "cancelled", withReason("Jury round cancelled.", why), me.id);
  });
}

/** Who of the jury came. */
export async function saveJuryPresent(db: DB, me: IncUser, id: string, presentIds: number[]): Promise<void> {
  mustIncubation(me, "incubation.manage");
  await db.transaction(async (tx) => {
    const r = await lockRound(tx, id);
    if (r.status === "CANCELLED" || r.onDay > todayInIndia()) throw new UserFacingError("Who came is recorded on the day of the round or later.");
    const jury = await tx.select({ id: incPeople.id, name: incPeople.name, was: incRoundJury.present }).from(incRoundJury).innerJoin(incPeople, eq(incPeople.id, incRoundJury.personId)).where(eq(incRoundJury.roundId, id));
    if (presentIds.some((p) => !jury.some((j) => j.id === p))) throw new UserFacingError("Please choose from this round's jury.");
    if (!presentIds.length) throw new UserFacingError("At least one jury member must have come.");
    if (jury.every((j) => j.was === presentIds.includes(j.id))) return;
    for (const j of jury) await tx.update(incRoundJury).set({ present: presentIds.includes(j.id) }).where(and(eq(incRoundJury.roundId, id), eq(incRoundJury.personId, j.id)));
    await incLog(tx, id, "jury present", `Present: ${jury.filter((j) => presentIds.includes(j.id)).map((j) => j.name).join(", ")}.`, me.id);
  });
}

/** What the jury decided on one start-up, with remarks. It can be put right until they join or meet another jury. */
export async function decideApplicant(db: DB, me: IncUser, roundId: string, applicantId: string, v: { result: RoundResult; marks: number[]; remarks: string }): Promise<void> {
  mustIncubation(me, "incubation.manage");
  if (!(v.result in ROUND_RESULT)) throw new UserFacingError("Please choose what the jury decided.");
  const remarks = words(v.remarks, 2000, "the jury's remarks");
  await db.transaction(async (tx) => {
    const r = await lockRound(tx, roundId);
    if (r.status === "CANCELLED") throw new UserFacingError("This round was cancelled.");
    if (r.onDay > todayInIndia()) throw new UserFacingError("The jury has not met yet.");
    const a = await lockApplicant(tx, applicantId);
    const [x] = await tx.select().from(incRoundApplicants).where(and(eq(incRoundApplicants.roundId, roundId), eq(incRoundApplicants.applicantId, applicantId)));
    if (!x) throw new UserFacingError("This start-up is not on this round.");
    if (a.status === "JOINED" || a.status === "WITHDRAWN") throw new UserFacingError(`${a.name} has ${a.status === "JOINED" ? "already joined" : "withdrawn"}.`);
    if (x.result) {
      const [later] = await tx.select({ id: incRounds.id }).from(incRoundApplicants).innerJoin(incRounds, eq(incRounds.id, incRoundApplicants.roundId)).where(and(eq(incRoundApplicants.applicantId, applicantId), ne(incRounds.id, roundId), ne(incRounds.status, "CANCELLED"), isNull(incRoundApplicants.result)));
      if (later) throw new UserFacingError("They are on another jury round now, so this decision stays.");
    }
    const criteria = x.marks.length ? x.marks.map((m) => m.criterion) : (await getIncSettings(tx)).juryCriteria;
    if (v.marks.length && (v.marks.length !== criteria.length || v.marks.some((m) => !Number.isInteger(m) || m < 1 || m > 5))) throw new UserFacingError("Please give every point a mark from 1 to 5, or leave them all empty.");
    const marks = v.marks.length ? criteria.map((criterion, i) => ({ criterion, score: v.marks[i] })) : [];
    await tx.update(incRoundApplicants).set({ result: v.result, marks, remarks, decidedBy: me.id, decidedAt: new Date() }).where(and(eq(incRoundApplicants.roundId, roundId), eq(incRoundApplicants.applicantId, applicantId)));
    await tx.update(incApplicants).set({ status: v.result === "AGAIN" ? "ENQUIRY" : v.result, closeReason: v.result === "REJECTED" ? remarks : "", updatedAt: new Date() }).where(eq(incApplicants.id, applicantId));
    await closeRoundIfDone(tx, roundId);
    const text = `Jury of ${formatDate(r.onDay)}: ${ROUND_RESULT[v.result].toLowerCase()}${x.result && x.result !== v.result ? ` (was ${ROUND_RESULT[x.result as RoundResult].toLowerCase()})` : ""}.${marks.length ? ` ${marks.map((m) => `${m.criterion} ${m.score}`).join(", ")}.` : ""} ${remarks}`;
    await incLog(tx, applicantId, "jury decided", text, me.id);
    await incLog(tx, roundId, "decided", `${a.name}. ${text}`, me.id);
  });
}

// ---- Joining and the registration fee -------------------------------------------------------------------------------------------------

/** A selected start-up becomes an incubatee; its registration fee, when there is one, is then due. */
export async function joinApplicant(db: DB, me: IncUser, applicantId: string, v: IncubateeInput, fee: string): Promise<string> {
  mustIncubation(me, "incubation.manage");
  const paise = fee.trim() ? parseRupees(fee) : 0;
  if (paise == null || paise < 0) throw new UserFacingError("Please write the registration fee as a number, or leave it empty.");
  return db.transaction(async (tx) => {
    const a = await lockApplicant(tx, applicantId);
    if (a.status !== "SELECTED") throw new UserFacingError(a.status === "JOINED" ? "They have already joined." : "Only a start-up the jury selected can join.");
    const tenantId = await saveIncubatee(tx as unknown as DB, me, null, v);
    await tx.update(incApplicants).set({ status: "JOINED", tenantId, updatedAt: new Date() }).where(eq(incApplicants.id, applicantId));
    await incLog(tx, applicantId, "joined", `Joined as an incubatee on ${formatDate(v.joinedOn)}.`, me.id);
    if (paise) {
      await tx.insert(incFees).values({ tenantId, amountPaise: paise });
      await incLog(tx, tenantId, "registration fee", `Registration fee of ${rs(paise)} to be received.`, me.id);
      await tellAccounts(tx, me.id, tenantId, `Registration fee due: ${v.name.trim()}`, `${rs(paise)}. Please record it when it is received.`, `fee-due:${tenantId}`);
    }
    return tenantId;
  });
}

async function tellAccounts(tx: Tx, by: string, tenantId: string, title: string, body: string, key: string) {
  const accounts = (await loadDirectory(tx)).levelHolders.get(11) ?? [];
  await sendNotices(tx, "incubation", accounts.filter((u) => u !== by).map((userId) => ({ userId, title, body, link: `/incubation/${tenantId}`, key })));
}

async function lockFee(tx: Tx, tenantId: string) {
  const [f] = await tx.select().from(incFees).where(eq(incFees.tenantId, tenantId)).for("update");
  if (!f) throw new UserFacingError("No registration fee is asked of this incubatee.");
  return f;
}

/** Sets or changes the fee, while nothing is billed or received. */
export async function setFee(db: DB, me: IncUser, tenantId: string, amount: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const paise = parseRupees(amount);
  if (paise == null || paise <= 0) throw new UserFacingError("Please write the registration fee as a number above zero.");
  await db.transaction(async (tx) => {
    const [t] = await tx.select({ id: admTenants.id }).from(admTenants).where(eq(admTenants.id, tenantId)).for("update");
    if (!t) throw new UserFacingError("This incubatee could not be found.");
    const [f] = await tx.select().from(incFees).where(eq(incFees.tenantId, tenantId)).for("update");
    if (f?.receivedOn || (f && (await liveInvoice(tx, f.invoiceDocId)))) throw new UserFacingError("The fee is already billed or received, so it cannot change.");
    if (f?.amountPaise === paise) return;
    if (f) await tx.update(incFees).set({ amountPaise: paise, updatedAt: new Date() }).where(eq(incFees.tenantId, tenantId));
    else await tx.insert(incFees).values({ tenantId, amountPaise: paise });
    await incLog(tx, tenantId, "registration fee", f ? `Registration fee changed from ${rs(f.amountPaise)} to ${rs(paise)}.` : `Registration fee of ${rs(paise)} to be received.`, me.id);
  });
}

/** A draft GST invoice for the fee, by the same steps as every other bill; Accounts raise it. */
export async function billFee(db: DB, me: IncUser, tenantId: string): Promise<{ id: string }> {
  mustIncubation(me, "incubation.manage");
  return db.transaction(async (tx) => {
    const f = await lockFee(tx, tenantId);
    if (f.receivedOn) throw new UserFacingError("The fee was already recorded as received, without an invoice.");
    if (await liveInvoice(tx, f.invoiceDocId)) throw new UserFacingError("The fee is already on an invoice.");
    const b = await incBillSettings(tx);
    if (!b.billedHere) throw new UserFacingError(`${b.entityName} bills the incubatees, so no invoice is made here (Settings > Incubation).`);
    const [set, adm, inv] = [await getIncSettings(tx), await getAdmSettings(tx), await getInvoiceSettings(tx)];
    if (set.feeGstPct == null || !set.feeHsnSac) throw new UserFacingError("The GST rate and the HSN/SAC code of the registration fee are not filled in yet (Settings > Incubation).");
    if (!adm.billPlaceOfSupply) throw new UserFacingError("The state of the bills is not filled in yet (Settings > Admin > Rent bills).");
    const [t] = await tx.select({ name: admTenants.name }).from(admTenants).where(eq(admTenants.id, tenantId));
    const company = await ensureTenantCompany(tx, tenantId, INCUBATEE_TAG, me.id);
    const doc = await startStandaloneDraft(tx, {
      companyId: company.id, deptCode: set.billDeptCode, placeOfSupplyCode: adm.billPlaceOfSupply, notes: inv.defaultNotes, paymentTerms: inv.defaultPaymentTerms, what: `the registration fee of ${t.name}`,
      lines: [{ description: "Incubation registration fee", hsnSac: set.feeHsnSac, uom: "Nos", qty: "1", unitPrice: (f.amountPaise / 100).toFixed(2), discountPct: "0", gstPct: set.feeGstPct }],
    }, me.id);
    await tx.update(incFees).set({ invoiceDocId: doc.id, updatedAt: new Date() }).where(eq(incFees.tenantId, tenantId));
    await incLog(tx, tenantId, "registration fee", "A draft invoice was made for the registration fee. Accounts check it and raise it.", me.id);
    const accounts = (await loadDirectory(tx)).levelHolders.get(11) ?? [];
    await sendNotices(tx, "invoicing", accounts.filter((u) => u !== me.id).map((userId) => ({ userId, title: `Draft invoice to check: ${t.name}`, body: "Incubation registration fee. Please check it and raise it.", link: `/invoicing/invoices/${doc.id}`, key: `inc-fee:${doc.id}` })));
    return doc;
  });
}

/** Accounts: the fee came in without an invoice of this ERP. */
export async function receiveFee(db: DB, me: IncUser, tenantId: string, v: { on: string; mode: string; reference: string }): Promise<void> {
  const on = day(v.on, "the day the fee was received", true);
  if (!(MONEY_MODES as readonly string[]).includes(v.mode)) throw new UserFacingError("Please choose how the money was paid.");
  const ref = words(v.reference, 80, "the receipt number or the reference");
  await db.transaction(async (tx) => {
    const f = await lockFee(tx, tenantId);
    if (await liveInvoice(tx, f.invoiceDocId)) throw new UserFacingError("The fee is on an invoice, so the payment is recorded on that invoice.");
    if (f.receivedOn && !f.refundedOn) throw new UserFacingError("The fee was already received.");
    if (f.refundedOn) throw new UserFacingError("The fee was refunded.");
    await tx.update(incFees).set({ receivedOn: on, receivedMode: v.mode, receivedRef: ref, updatedAt: new Date() }).where(eq(incFees.tenantId, tenantId));
    await incLog(tx, tenantId, "registration fee", `Registration fee of ${rs(f.amountPaise)} received on ${formatDate(on)}, ${v.mode} ${ref}.`, me.id);
  });
}

export async function refundFee(db: DB, me: IncUser, tenantId: string, onDay: string, reason: string): Promise<void> {
  const on = day(onDay, "the day of the refund", true);
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const f = await lockFee(tx, tenantId);
    if (!f.receivedOn) throw new UserFacingError((await liveInvoice(tx, f.invoiceDocId)) ? "The fee is on an invoice. A credit note in Invoicing gives it back." : "The fee has not been received.");
    if (f.refundedOn) throw new UserFacingError("The fee was already refunded.");
    if (on < f.receivedOn) throw new UserFacingError("The refund cannot be before the day the fee was received.");
    await tx.update(incFees).set({ refundedOn: on, refundReason: why, updatedAt: new Date() }).where(eq(incFees.tenantId, tenantId));
    await incLog(tx, tenantId, "registration fee", withReason(`Registration fee of ${rs(f.amountPaise)} refunded on ${formatDate(on)}.`, why), me.id);
  });
}
