/**
 * Admin's rents and electricity (Module 10, part 1, stage A2). The rule: a rent or an electricity rate is never changed by typing a new one in. A change
 * is ASKED for (with the day it should start and a narration saying why), goes through the approval table's row 21 (asked by Admin, first approved by the
 * HR and Admin head, then by the MD), and only when the final approval is given does it become a new rent period or electricity term. Every period and
 * term is kept, so what was charged on any day can always be told. The very first rent comes with the agreement (stage A1) and the very first electricity
 * arrangement is set up once, here, like the agreement's first rent; every change after that is asked for. Meter readings are added and, if wrong,
 * corrected with a reason; none is deleted. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNotNull, lt, gt } from "drizzle-orm";
import { ADMIN_DEPT_CODES } from "../lib/admin/access";
import { amountForUnits, describeTerm, parseReading, parseUnitRate, sameTerm, unitsBetween, type ElectricityMode } from "../lib/admin/electricity";
import { monthLabel, monthOf } from "../lib/admin/rent-bill";
import { ADM_LIMIT, isIsoDay } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { parseRupees } from "../lib/money-input";
import { addDays, todayInIndia } from "../lib/tickets";
import { admLog, nameOf, needReason, told, uuidLike } from "./admin-common";
import { MAX_RENT_PAISE } from "./admin-tenant-writer";
import type { DB, Tx } from "./client";
import { cancelFlow, raiseFlow } from "./flow-writer";
import { UserFacingError } from "./quote-writer";
import { departments, flowSteps, invoiceDocs, type FlowRequest } from "./schema";
import { admAgreementPeriods, admAgreements, admElectricityTerms, admMeterReadings, admRateRequests, admRentBills, admSpaces, admTenants, type AdmElectricityTerm, type AdmRateRequest } from "./schema-admin";

/** The kind of request in the approval flow, and the approval table's row for it. */
export const RATE_SUBJECT = "adm_rate_change";
export const RATE_RULE = "rent_electricity_rate";

const rs = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const termOf = (t: Pick<AdmElectricityTerm, "mode" | "fixedMonthlyPaise" | "unitRatePaise">) => ({ mode: t.mode as ElectricityMode, fixedMonthlyPaise: t.fixedMonthlyPaise, unitRatePaise: t.unitRatePaise });
const sentenceOf = <T,>(fn: () => T): T => told(fn);

/** The Admin department's code in this database (ADMIN, or ADM where the older demo department of the same meaning exists). */
async function adminDeptCode(tx: DB | Tx): Promise<string | null> {
  const [d] = await tx.select({ code: departments.code }).from(departments).where(inArray(departments.code, [...ADMIN_DEPT_CODES])).limit(1);
  return d?.code ?? null;
}

async function loadAgreement(tx: Tx, agreementId: string) {
  if (!uuidLike(agreementId)) throw new UserFacingError("This agreement could not be found.");
  const [row] = await tx
    .select({ a: admAgreements, tenantName: admTenants.name, spaceName: admSpaces.name })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(eq(admAgreements.id, agreementId));
  if (!row) throw new UserFacingError("This agreement could not be found.");
  // The agreement row is the lock for everything done to its rent, electricity and requests: two people cannot slip two changes past each other.
  await tx.select({ id: admAgreements.id }).from(admAgreements).where(eq(admAgreements.id, agreementId)).for("update");
  return row;
}

/** The last day an agreement runs: the day it was ended, or its end date. */
const lastDayOf = (a: { status: string; endsOn: string; endedOn: string | null }) => (a.status === "ENDED" && a.endedOn ? a.endedOn : a.endsOn);

function checkEffective(effectiveFrom: string, last: { fromDate: string; toDate: string }, what: string) {
  if (!isIsoDay(effectiveFrom)) throw new UserFacingError("Please choose the day the change starts.");
  if (effectiveFrom <= last.fromDate) throw new UserFacingError(`The new ${what} must start after ${formatDate(last.fromDate)}, the day the current one began.`);
  if (effectiveFrom > last.toDate) throw new UserFacingError(`The new ${what} must start on or before the agreement's last day, ${formatDate(last.toDate)}.`);
}

async function waitingRequest(tx: Tx, agreementId: string, kind: "RENT" | "ELECTRICITY") {
  const [w] = await tx.select({ id: admRateRequests.id }).from(admRateRequests).where(and(eq(admRateRequests.agreementId, agreementId), eq(admRateRequests.kind, kind), eq(admRateRequests.status, "WAITING")));
  return w ?? null;
}

// ---- Asking for a change ----------------------------------------------------------------------------------------------------

export interface RentChangeInput {
  agreementId: string;
  effectiveFrom: string;
  /** The new monthly rent in rupees as typed ("27,500"). */
  newRent: string;
  /** Why (at least 5 letters): kept with the request, in History and in the approval. */
  narration: string;
}

/** Checks a new rent against the agreement as it is now; used when asking and again just before the final approval. Gives back what the screens and History need. */
async function checkRentChange(tx: Tx, agreementId: string, effectiveFrom: string, newPaise: number) {
  const ag = await loadAgreement(tx, agreementId);
  if (ag.a.status !== "ACTIVE") throw new UserFacingError("This agreement has ended, so its rent cannot be changed.");
  const [last] = await tx.select().from(admAgreementPeriods).where(eq(admAgreementPeriods.agreementId, agreementId)).orderBy(desc(admAgreementPeriods.fromDate)).limit(1);
  if (!last) throw new UserFacingError("This agreement has no rent on record yet.");
  checkEffective(effectiveFrom, last, "rent");
  if (last.monthlyRentPaise === newPaise) throw new UserFacingError(`That is the same as the current rent, ${rs(last.monthlyRentPaise)} a month.`);
  return { ag, last };
}

export async function askRentChange(db: DB, userId: string, input: RentChangeInput): Promise<{ id: string }> {
  const paise = parseRupees(String(input.newRent ?? ""));
  if (paise == null || paise <= 0) throw new UserFacingError("Please enter the new monthly rent as a number above zero, for example 27500.");
  if (paise > MAX_RENT_PAISE) throw new UserFacingError("The monthly rent looks too large. Please check it (the most that can be saved is 1,00,00,000 rupees a month).");
  const narration = needReason(input.narration);
  return db.transaction(async (tx) => {
    const { ag, last } = await checkRentChange(tx, input.agreementId, input.effectiveFrom, paise);
    if (await waitingRequest(tx, ag.a.id, "RENT")) throw new UserFacingError("A change of this agreement's rent is already waiting for approval. Wait for the answer, or withdraw it first.");
    const [row] = await tx.insert(admRateRequests).values({ agreementId: ag.a.id, kind: "RENT", effectiveFrom: input.effectiveFrom, newRentPaise: paise, narration, requestedBy: userId }).returning({ id: admRateRequests.id });
    const summary = `Change the rent of ${ag.tenantName} for ${ag.spaceName} from ${rs(last.monthlyRentPaise)} to ${rs(paise)} a month, from ${formatDate(input.effectiveFrom)}`;
    const flow = await raiseFlow(tx, {
      ruleKey: RATE_RULE,
      subjectKind: RATE_SUBJECT,
      subjectId: row.id,
      subjectLabel: `Rent: ${ag.tenantName}, ${ag.spaceName}`,
      link: `/admin/tenants/${ag.a.tenantId}`,
      deptCode: await adminDeptCode(tx),
      summary,
      reason: narration,
      payload: { kind: "RENT", agreementId: ag.a.id, effectiveFrom: input.effectiveFrom, fromPaise: last.monthlyRentPaise, toPaise: paise },
      requestedBy: userId,
      // Who may ask is the module's right (admin.rates, checked by the action), as for a quotation's special rate; the table still says who approves.
      checkRequester: false,
    });
    await tx.update(admRateRequests).set({ flowRequestId: flow.id }).where(eq(admRateRequests.id, row.id));
    await admLog(tx, { kind: "agreement", id: ag.a.id }, "rent change asked", `Asked to change the rent from ${rs(last.monthlyRentPaise)} to ${rs(paise)} a month from ${input.effectiveFrom}. Waiting for approval.`, userId, narration);
    return { id: row.id };
  });
}

export interface ElectricityInput {
  agreementId: string;
  mode: string;
  /** For FIXED: the amount a month in rupees as typed. */
  monthlyAmount: string;
  /** For METER: the price of one unit in rupees as typed ("9.5"). */
  unitRate: string;
}

/** What was typed as an arrangement: the mode with its one amount, or a plain message. */
function cleanTerm(input: ElectricityInput): { mode: ElectricityMode; fixedMonthlyPaise: number | null; unitRatePaise: string | null } {
  if (input.mode === "FIXED") {
    const paise = parseRupees(String(input.monthlyAmount ?? ""));
    if (paise == null || paise <= 0) throw new UserFacingError("Please enter the fixed amount a month as a number above zero, for example 2000.");
    if (paise > MAX_RENT_PAISE) throw new UserFacingError("The monthly amount looks too large. Please check it.");
    return { mode: "FIXED", fixedMonthlyPaise: paise, unitRatePaise: null };
  }
  if (input.mode === "METER") return { mode: "METER", fixedMonthlyPaise: null, unitRatePaise: sentenceOf(() => parseUnitRate(input.unitRate)) };
  throw new UserFacingError("Please choose how electricity is charged: a fixed amount a month, or by the meter.");
}

export interface ElectricityChangeInput extends ElectricityInput {
  effectiveFrom: string;
  narration: string;
}

async function lastTerm(tx: Tx, agreementId: string) {
  const [last] = await tx.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementId)).orderBy(desc(admElectricityTerms.fromDate)).limit(1);
  return last ?? null;
}

async function checkElectricityChange(tx: Tx, agreementId: string, effectiveFrom: string, next: { mode: ElectricityMode; fixedMonthlyPaise: number | null; unitRatePaise: string | null }) {
  const ag = await loadAgreement(tx, agreementId);
  if (ag.a.status !== "ACTIVE") throw new UserFacingError("This agreement has ended, so its electricity cannot be changed.");
  const last = await lastTerm(tx, agreementId);
  if (!last) throw new UserFacingError("Electricity is not set up for this agreement yet. Set it up first; changes after that are asked for.");
  checkEffective(effectiveFrom, last, "electricity arrangement");
  if (sameTerm(termOf(last), next)) throw new UserFacingError(`That is the same as the present arrangement (${describeTerm(termOf(last))}).`);
  return { ag, last };
}

export async function askElectricityChange(db: DB, userId: string, input: ElectricityChangeInput): Promise<{ id: string }> {
  const next = cleanTerm(input);
  const narration = needReason(input.narration);
  return db.transaction(async (tx) => {
    const { ag, last } = await checkElectricityChange(tx, input.agreementId, input.effectiveFrom, next);
    if (await waitingRequest(tx, ag.a.id, "ELECTRICITY")) throw new UserFacingError("A change of this agreement's electricity is already waiting for approval. Wait for the answer, or withdraw it first.");
    const [row] = await tx
      .insert(admRateRequests)
      .values({ agreementId: ag.a.id, kind: "ELECTRICITY", effectiveFrom: input.effectiveFrom, newMode: next.mode, newFixedMonthlyPaise: next.fixedMonthlyPaise, newUnitRatePaise: next.unitRatePaise, narration, requestedBy: userId })
      .returning({ id: admRateRequests.id });
    const from = describeTerm(termOf(last));
    const to = describeTerm(next);
    const flow = await raiseFlow(tx, {
      ruleKey: RATE_RULE,
      subjectKind: RATE_SUBJECT,
      subjectId: row.id,
      subjectLabel: `Electricity: ${ag.tenantName}, ${ag.spaceName}`,
      link: `/admin/tenants/${ag.a.tenantId}`,
      deptCode: await adminDeptCode(tx),
      summary: `Change the electricity of ${ag.tenantName} for ${ag.spaceName} from ${from} to ${to}, from ${formatDate(input.effectiveFrom)}`,
      reason: narration,
      payload: { kind: "ELECTRICITY", agreementId: ag.a.id, effectiveFrom: input.effectiveFrom, from, to },
      requestedBy: userId,
      checkRequester: false,
    });
    await tx.update(admRateRequests).set({ flowRequestId: flow.id }).where(eq(admRateRequests.id, row.id));
    await admLog(tx, { kind: "agreement", id: ag.a.id }, "electricity change asked", `Asked to change the electricity from ${from} to ${to} from ${input.effectiveFrom}. Waiting for approval.`, userId, narration);
    return { id: row.id };
  });
}

/** The person who asked withdraws a change that is still waiting (the approval flow checks it is theirs and still waiting). */
export async function withdrawRateChange(db: DB, userId: string, rateRequestId: string, reason: string): Promise<void> {
  if (!uuidLike(rateRequestId)) throw new UserFacingError("This request could not be found.");
  const [row] = await db.select().from(admRateRequests).where(eq(admRateRequests.id, rateRequestId));
  if (!row) throw new UserFacingError("This request could not be found.");
  if (row.status !== "WAITING" || !row.flowRequestId) throw new UserFacingError("Only a request that is still waiting can be withdrawn.");
  await cancelFlow(db, row.flowRequestId, userId, reason);
}

// ---- The first electricity arrangement ---------------------------------------------------------------------------------------

export interface ElectricitySetupInput extends ElectricityInput {
  /** The day it starts (an agreement's start date, usually). */
  from: string;
}

/** Sets electricity up for an agreement that has none: like the first rent, it is part of the agreement. Every later change is asked for and approved. */
export async function setupElectricity(db: DB, userId: string, input: ElectricitySetupInput): Promise<{ id: string }> {
  const next = cleanTerm(input);
  return db.transaction(async (tx) => {
    const ag = await loadAgreement(tx, input.agreementId);
    if (ag.a.status !== "ACTIVE") throw new UserFacingError("This agreement has ended.");
    if (await lastTerm(tx, ag.a.id)) throw new UserFacingError("Electricity is already set up for this agreement. A change is asked for and approved.");
    if (!isIsoDay(input.from)) throw new UserFacingError("Please choose the day electricity starts.");
    if (input.from < ag.a.startsOn || input.from > ag.a.endsOn) throw new UserFacingError(`The day must be within the agreement, ${formatDate(ag.a.startsOn)} to ${formatDate(ag.a.endsOn)}.`);
    const [row] = await tx
      .insert(admElectricityTerms)
      .values({ agreementId: ag.a.id, fromDate: input.from, toDate: ag.a.endsOn, mode: next.mode, fixedMonthlyPaise: next.fixedMonthlyPaise, unitRatePaise: next.unitRatePaise, reason: "First electricity arrangement of the agreement", createdBy: userId })
      .returning({ id: admElectricityTerms.id });
    await admLog(tx, { kind: "agreement", id: ag.a.id }, "electricity set up", `Electricity for ${ag.tenantName}, ${ag.spaceName}: ${describeTerm(next)}, from ${input.from}.`, userId);
    return { id: row.id };
  });
}

// ---- What the approval does ---------------------------------------------------------------------------------------------------

async function rowFor(tx: Tx, req: FlowRequest): Promise<AdmRateRequest | null> {
  if (!req.subjectId || !uuidLike(req.subjectId)) return null;
  const [row] = await tx.select().from(admRateRequests).where(eq(admRateRequests.id, req.subjectId)).for("update");
  return row ?? null;
}

/** Runs just before the final approval is recorded: the change must still fit the agreement as it is now, or the approval is refused (and nothing is saved). */
export async function rateBeforeFinal(tx: Tx, req: FlowRequest): Promise<void> {
  const row = await rowFor(tx, req);
  if (!row || row.status !== "WAITING") throw new UserFacingError("This request is no longer waiting, so it cannot be approved.");
  const stale = (e: unknown) => {
    if (e instanceof UserFacingError) throw new UserFacingError(`This change can no longer be made: ${e.message} Reject it, and ask again if it is still needed.`);
    throw e;
  };
  try {
    if (row.kind === "RENT") await checkRentChange(tx, row.agreementId, row.effectiveFrom, row.newRentPaise!);
    else await checkElectricityChange(tx, row.agreementId, row.effectiveFrom, { mode: row.newMode as ElectricityMode, fixedMonthlyPaise: row.newFixedMonthlyPaise, unitRatePaise: row.newUnitRatePaise });
  } catch (e) {
    stale(e);
  }
}

const deciderOf = async (tx: Tx, requestId: string, actions: string[]): Promise<{ userId: string | null; reason: string | null }> => {
  const [s] = await tx.select({ userId: flowSteps.userId, reason: flowSteps.reason }).from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, actions))).orderBy(desc(flowSteps.id)).limit(1);
  return { userId: s?.userId ?? null, reason: s?.reason ?? null };
};

/** The final approval: the new rent period or electricity term starts on its day, the one before it ends the day before. */
export async function applyRateApproved(tx: Tx, req: FlowRequest): Promise<void> {
  const row = await rowFor(tx, req);
  if (!row || row.status !== "WAITING") return;
  const who = await deciderOf(tx, req.id, ["APPROVE"]);
  const by = who.userId ?? row.requestedBy;
  const ag = await loadAgreement(tx, row.agreementId);
  if (row.kind === "RENT") {
    const [last] = await tx.select().from(admAgreementPeriods).where(eq(admAgreementPeriods.agreementId, row.agreementId)).orderBy(desc(admAgreementPeriods.fromDate)).limit(1);
    await tx.update(admAgreementPeriods).set({ toDate: addDays(row.effectiveFrom, -1) }).where(eq(admAgreementPeriods.id, last.id));
    await tx.insert(admAgreementPeriods).values({ agreementId: row.agreementId, fromDate: row.effectiveFrom, toDate: last.toDate, monthlyRentPaise: row.newRentPaise!, reason: row.narration, createdBy: row.requestedBy });
    await admLog(tx, { kind: "agreement", id: row.agreementId }, "rent changed", `The rent of ${ag.tenantName} for ${ag.spaceName} changed from ${rs(last.monthlyRentPaise)} to ${rs(row.newRentPaise!)} a month, from ${row.effectiveFrom} (approved).`, by, row.narration);
  } else {
    const last = (await lastTerm(tx, row.agreementId))!;
    const next = { mode: row.newMode as ElectricityMode, fixedMonthlyPaise: row.newFixedMonthlyPaise, unitRatePaise: row.newUnitRatePaise };
    await tx.update(admElectricityTerms).set({ toDate: addDays(row.effectiveFrom, -1) }).where(eq(admElectricityTerms.id, last.id));
    await tx.insert(admElectricityTerms).values({ agreementId: row.agreementId, fromDate: row.effectiveFrom, toDate: last.toDate, ...next, reason: row.narration, createdBy: row.requestedBy });
    await admLog(tx, { kind: "agreement", id: row.agreementId }, "electricity changed", `The electricity of ${ag.tenantName} for ${ag.spaceName} changed from ${describeTerm(termOf(last))} to ${describeTerm(next)}, from ${row.effectiveFrom} (approved).`, by, row.narration);
  }
  await tx.update(admRateRequests).set({ status: "APPROVED", decidedAt: new Date() }).where(eq(admRateRequests.id, row.id));
}

/** The request was rejected, or the person who asked withdrew it: nothing changes, and History says so. */
export async function rateEnded(tx: Tx, req: FlowRequest, how: "rejected" | "withdrawn"): Promise<void> {
  const row = await rowFor(tx, req);
  if (!row || row.status !== "WAITING") return;
  const who = await deciderOf(tx, req.id, how === "rejected" ? ["REJECT"] : ["CANCEL"]);
  await tx.update(admRateRequests).set({ status: how === "rejected" ? "REJECTED" : "CANCELLED", decidedAt: new Date() }).where(eq(admRateRequests.id, row.id));
  const what = row.kind === "RENT" ? "rent" : "electricity";
  await admLog(tx, { kind: "agreement", id: row.agreementId }, `${what} change ${how}`, `The request to change the ${what} from ${row.effectiveFrom} was ${how}. Nothing was changed.`, who.userId ?? row.requestedBy, who.reason);
}

// ---- Meter readings -------------------------------------------------------------------------------------------------------------

export interface MeterReadingInput {
  agreementId: string;
  readOn: string;
  reading: string;
  note: string;
}

/** The readings on either side of a day (not counting the reading `exceptId`, when one is being corrected). */
async function neighbours(tx: Tx, agreementId: string, day: string, exceptId?: string) {
  const [prev] = await tx.select().from(admMeterReadings).where(and(eq(admMeterReadings.agreementId, agreementId), lt(admMeterReadings.readOn, day))).orderBy(desc(admMeterReadings.readOn)).limit(1);
  const [next] = await tx.select().from(admMeterReadings).where(and(eq(admMeterReadings.agreementId, agreementId), gt(admMeterReadings.readOn, day))).orderBy(asc(admMeterReadings.readOn)).limit(1);
  void exceptId;
  return { prev: prev ?? null, next: next ?? null };
}

function checkAgainstNeighbours(reading: string, n: { prev: { reading: string; readOn: string } | null; next: { reading: string; readOn: string } | null }) {
  if (n.prev && unitsBetween(n.prev.reading, reading) == null) throw new UserFacingError(`The reading is lower than the one on ${formatDate(n.prev.readOn)} (${Number(n.prev.reading).toLocaleString("en-IN")}). Please check it. If the meter was changed, tell Admin's head.`);
  if (n.next && unitsBetween(reading, n.next.reading) == null) throw new UserFacingError(`The reading is higher than the one on ${formatDate(n.next.readOn)} (${Number(n.next.reading).toLocaleString("en-IN")}). Please check it.`);
}

/**
 * A plain warning when a reading is dated in a month whose rent bill is already raised (that bill does not change: the units after the reading it ended on go
 * on the next bill), or before a raised bill that starts below it (those units are on that bill already); null when neither applies. Issue #165.
 */
export async function billedMonthWarning(tx: DB | Tx, agreementId: string, readOn: string, reading: string): Promise<string | null> {
  const raised = await tx
    .select({ month: admRentBills.month, from: admRentBills.meterFromReading, to: admRentBills.meterToReading, toOn: admRentBills.meterToOn })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .where(and(eq(admRentBills.agreementId, agreementId), eq(invoiceDocs.status, "RAISED"), isNotNull(admRentBills.meterFromReading), isNotNull(admRentBills.meterToReading)));
  const month = monthOf(readOn);
  const inMonth = raised.find((r) => r.month === month);
  if (inMonth) return `The rent bill of ${monthLabel(month)} is already raised, up to meter ${Number(inMonth.to)} (read on ${formatDate(inMonth.toOn as string)}). It does not change: the units after that reading go on the next bill, so none is lost.`;
  const later = raised.filter((r) => r.month > month).sort((x, y) => x.month.localeCompare(y.month))[0];
  if (later && Number(reading) > Number(later.from)) return `The raised bill of ${monthLabel(later.month)} already starts from meter ${Number(later.from)}, so the units up to this reading are billed there. The draft of ${monthLabel(month)} will not take them: leave its electricity out and say why.`;
  return null;
}

export async function addMeterReading(db: DB, userId: string, input: MeterReadingInput): Promise<{ id: string; warning: string | null }> {
  const reading = sentenceOf(() => parseReading(input.reading));
  const note = told(() => String(input.note ?? "").replace(/\s+/g, " ").trim());
  if (note.length > ADM_LIMIT.short) throw new UserFacingError(`Please keep the note under ${ADM_LIMIT.short} characters.`);
  if (!isIsoDay(input.readOn)) throw new UserFacingError("Please choose the day of the reading.");
  if (input.readOn > todayInIndia()) throw new UserFacingError("A reading cannot be dated in the future.");
  return db.transaction(async (tx) => {
    const ag = await loadAgreement(tx, input.agreementId);
    const [metered] = await tx.select({ id: admElectricityTerms.id }).from(admElectricityTerms).where(and(eq(admElectricityTerms.agreementId, ag.a.id), eq(admElectricityTerms.mode, "METER"))).limit(1);
    if (!metered) throw new UserFacingError("This agreement's electricity is not by the meter, so there are no readings to keep.");
    if (input.readOn < ag.a.startsOn || input.readOn > lastDayOf(ag.a)) throw new UserFacingError(`The day must be within the agreement, ${formatDate(ag.a.startsOn)} to ${formatDate(lastDayOf(ag.a))}.`);
    const [same] = await tx.select({ id: admMeterReadings.id }).from(admMeterReadings).where(and(eq(admMeterReadings.agreementId, ag.a.id), eq(admMeterReadings.readOn, input.readOn)));
    if (same) throw new UserFacingError("There is already a reading for this day. Correct that one instead.");
    const n = await neighbours(tx, ag.a.id, input.readOn);
    checkAgainstNeighbours(reading, n);
    const by = await nameOf(tx, userId);
    const [row] = await tx.insert(admMeterReadings).values({ agreementId: ag.a.id, readOn: input.readOn, reading, note, createdBy: userId, byName: by }).returning({ id: admMeterReadings.id });
    const units = n.prev ? unitsBetween(n.prev.reading, reading) : null;
    await admLog(tx, { kind: "agreement", id: ag.a.id }, "meter reading", `Meter reading of ${ag.tenantName}, ${ag.spaceName} on ${input.readOn}: ${Number(reading).toLocaleString("en-IN")}${units != null ? ` (${Number(units).toLocaleString("en-IN")} units since ${n.prev!.readOn})` : " (the starting reading)"}.`, userId);
    return { id: row.id, warning: await billedMonthWarning(tx, ag.a.id, input.readOn, reading) };
  });
}

export interface MeterCorrection {
  id: string;
  reading: string;
  reason: string;
}

/** A wrong reading is corrected, with a reason that stays in History (the old number too). It must still fit between its neighbours. */
export async function correctMeterReading(db: DB, userId: string, input: MeterCorrection): Promise<{ warning: string | null }> {
  if (!uuidLike(input.id)) throw new UserFacingError("This reading could not be found.");
  const reading = sentenceOf(() => parseReading(input.reading));
  const why = needReason(input.reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admMeterReadings).where(eq(admMeterReadings.id, input.id));
    if (!cur) throw new UserFacingError("This reading could not be found.");
    const ag = await loadAgreement(tx, cur.agreementId);
    const [locked] = await tx.select().from(admMeterReadings).where(eq(admMeterReadings.id, input.id)).for("update");
    if (Number(locked.reading) === Number(reading)) throw new UserFacingError("That is the same as the reading already saved.");
    checkAgainstNeighbours(reading, await neighbours(tx, cur.agreementId, cur.readOn));
    await tx.update(admMeterReadings).set({ reading, updatedAt: new Date() }).where(eq(admMeterReadings.id, cur.id));
    await admLog(tx, { kind: "agreement", id: cur.agreementId }, "meter reading corrected", `Corrected the meter reading of ${ag.tenantName}, ${ag.spaceName} on ${cur.readOn} from ${Number(cur.reading).toLocaleString("en-IN")} to ${Number(reading).toLocaleString("en-IN")}.`, userId, why);
    return { warning: await billedMonthWarning(tx, cur.agreementId, cur.readOn, reading) };
  });
}

export { amountForUnits };
