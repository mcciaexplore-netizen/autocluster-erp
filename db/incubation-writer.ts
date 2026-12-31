/**
 * Incubation (Module 10): an incubatee's profile, agreement, deposit, longer stay and service requests. An incubatee is one of Admin's tenants, so the tenant,
 * the agreement and the rent bill are written by Admin's own writers. Kept free of Next.js imports.
 */
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { ADM_LIMIT, isIsoDay, rangesOverlap } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { canWorkRequest } from "../lib/incubation/access";
import { MONEY_MODES, monthsLater } from "../lib/incubation/rules";
import { parseRupees } from "../lib/money-input";
import { withReason } from "../lib/reason";
import { todayInIndia } from "../lib/tickets";
import { admLog, needReason, uuidLike } from "./admin-common";
import { makeRentDrafts, type DraftRun } from "./admin-rent-bill-writer";
import { addAgreement, endAgreement, saveTenant, setTenantStatus, type AgreementInput, type TenantInput } from "./admin-tenant-writer";
import type { DB, Tx } from "./client";
import { cancelFlow, raiseFlow } from "./flow-writer";
import { billingEntity, deptName, headsOf, INC, INC_NOTICE_KIND, incBillSettings, incLog, incubationPeople, mustIncubation, nextRequestNumber, getIncSettings, type IncUser } from "./incubation-common";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { departments, type FlowRequest } from "./schema";
import { admAgreementPeriods, admAgreements, admElectricityTerms, admSpaces, admTenants } from "./schema-admin";
import { incCategories, incDeposits, incExtensions, incProfiles, incRequests, incSettings } from "./schema-incubation";
import { incMentorLinks } from "./schema-incubation-more";

export const EXTENSION_SUBJECT = "inc_extension";
export const EXTENSION_RULE = "incubation_extension";
/** The label on the company made from an incubatee for its first bill. */
export const INCUBATEE_TAG = "Incubatee";
const rs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function words(v: string, max: number, what: string, required = false): string {
  const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (required && !s) throw new UserFacingError(`Please write ${what}.`);
  if (s.length > max) throw new UserFacingError(`Please keep ${what} under ${max} characters.`);
  return s;
}
function rupees(v: string, what: string, zero = false): number {
  const p = parseRupees(String(v ?? ""));
  if (p == null || p < 0 || (!zero && p === 0)) throw new UserFacingError(`Please write ${what} as a number${zero ? ", 0 or more" : " above zero"}, for example 50000.`);
  if (p > 1_000_000_000) throw new UserFacingError("This amount looks too large. Please check it.");
  return p;
}
function pastDay(v: string, what: string): string {
  if (!isIsoDay(v)) throw new UserFacingError(`Please choose ${what}.`);
  if (v > todayInIndia()) throw new UserFacingError("The day cannot be in the future.");
  return v;
}
function mode(v: string): string {
  if (!(MONEY_MODES as readonly string[]).includes(v)) throw new UserFacingError("Please choose how the money was paid.");
  return v;
}

// ---- Incubatees ---------------------------------------------------------------------------------------------------------------

export interface IncubateeInput extends Omit<TenantInput, "id"> { founders: string; sector: string; stage: string; startupNo: string; about: string; seats: string; joinedOn: string }

async function lockProfile(tx: Tx, tenantId: string) {
  const [p] = uuidLike(tenantId) ? await tx.select().from(incProfiles).where(eq(incProfiles.tenantId, tenantId)).for("update") : [];
  if (!p) throw new UserFacingError("This incubatee could not be found.");
  return p;
}
async function mustBeWithUs(tx: Tx, tenantId: string) {
  const p = await lockProfile(tx, tenantId);
  if (p.status !== "ACTIVE") throw new UserFacingError("This incubatee is not with us any more. Bring them back first.");
  return p;
}

export async function saveIncubatee(db: DB, me: IncUser, id: string | null, v: IncubateeInput): Promise<string> {
  mustIncubation(me, "incubation.manage");
  if (!isIsoDay(v.joinedOn)) throw new UserFacingError("Please choose the day they joined.");
  const profile = {
    founders: words(v.founders, ADM_LIMIT.short, "the founders"), sector: words(v.sector, 120, "the sector"), stage: words(v.stage, 60, "the stage"),
    startupNo: words(v.startupNo, ADM_LIMIT.id, "the recognition number"), about: words(v.about, ADM_LIMIT.text, "what they do"), seats: seatsOf(v.seats), joinedOn: v.joinedOn,
  };
  const tenant = { name: v.name, contactName: v.contactName, phone: v.phone, email: v.email, pan: v.pan, gstin: v.gstin, address: v.address };
  return db.transaction(async (tx) => {
    const cur = id ? await lockProfile(tx, id) : null;
    const stages = (await getIncSettings(tx)).stages;
    if (profile.stage && profile.stage !== cur?.stage && !stages.includes(profile.stage)) throw new UserFacingError("Please choose the stage from the list.");
    if (!cur || cur.status === "ACTIVE") await seatsFree(tx, profile.seats, id);
    const tenantId = (await saveTenant(tx as unknown as DB, me.id, { ...tenant, id: id ?? undefined })).id;
    if (!cur) {
      await tx.insert(incProfiles).values({ ...profile, tenantId, createdBy: me.id });
      await incLog(tx, tenantId, "added", `Added the incubatee ${tenant.name.trim()}, with us from ${formatDate(profile.joinedOn)}.`, me.id);
      return tenantId;
    }
    const LABEL = { founders: "founders", sector: "sector", stage: "stage", startupNo: "start-up recognition number", about: "what they do", seats: "seats", joinedOn: "joining day" } as const;
    const changed = (Object.keys(LABEL) as (keyof typeof LABEL)[]).filter((k) => cur[k] !== profile[k]);
    if (changed.length) {
      await tx.update(incProfiles).set({ ...profile, updatedAt: new Date() }).where(eq(incProfiles.tenantId, tenantId));
      await incLog(tx, tenantId, "changed", `Changed the ${changed.map((k) => LABEL[k]).join(", ")}.`, me.id);
    }
    return tenantId;
  });
}

const seatsOf = (v: string): number => {
  const s = (v ?? "").trim();
  if (s && !/^\d{1,4}$/.test(s)) throw new UserFacingError("Please write the seats as a whole number, 0 or more.");
  return Number(s || 0);
};
/** The seats of the centre (Settings > Incubation) are never given out twice. The settings row is locked, so two people cannot both take the last ones. */
async function seatsFree(tx: Tx, wanted: number, exceptId: string | null): Promise<void> {
  if (!wanted) return;
  await getIncSettings(tx);
  const [s] = await tx.select({ total: incSettings.seatsTotal }).from(incSettings).where(eq(incSettings.id, 1)).for("update");
  if (s.total == null) return;
  const others = await tx.select({ n: incProfiles.seats }).from(incProfiles).where(and(eq(incProfiles.status, "ACTIVE"), exceptId ? ne(incProfiles.tenantId, exceptId) : undefined));
  const free = s.total - others.reduce((n, o) => n + o.n, 0);
  if (wanted > free) throw new UserFacingError(`Only ${Math.max(0, free)} of the ${s.total} seats are free.`);
}

/** Graduated or left: the agreements must be ended and the deposit settled first. */
export async function closeIncubatee(db: DB, me: IncUser, id: string, how: "GRADUATED" | "LEFT", leftOn: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const day = pastDay(leftOn, "the day they left");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const p = await mustBeWithUs(tx, id);
    if (day < p.joinedOn) throw new UserFacingError("They cannot leave before the day they joined.");
    const ags = await tx.select({ id: admAgreements.id, status: admAgreements.status }).from(admAgreements).where(eq(admAgreements.tenantId, id));
    if (ags.some((a) => a.status === "ACTIVE")) throw new UserFacingError("They still have an agreement that has not been ended. End the agreement first.");
    const held = ags.length ? await tx.select().from(incDeposits).where(inArray(incDeposits.agreementId, ags.map((a) => a.id))) : [];
    if (held.some((d) => d.receivedOn && !d.refundedOn)) throw new UserFacingError("Their security deposit is still held. Accounts must record its refund first.");
    await setTenantStatus(tx as unknown as DB, me.id, id, "ENDED", why);
    // Their mentors are free again; one who was only to start later ends on the day it would have started.
    await tx.update(incMentorLinks).set({ toDay: sql`greatest(${incMentorLinks.fromDay}, ${day}::date)` }).where(and(eq(incMentorLinks.tenantId, id), isNull(incMentorLinks.toDay)));
    await tx.update(incProfiles).set({ status: how, leftOn: day, leftReason: why, updatedAt: new Date() }).where(eq(incProfiles.tenantId, id));
    await incLog(tx, id, "left", withReason(`${how === "GRADUATED" ? "Graduated" : "Left"} on ${formatDate(day)}.`, why), me.id);
  });
}

export async function bringBackIncubatee(db: DB, me: IncUser, id: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const p = await lockProfile(tx, id);
    if (p.status === "ACTIVE") throw new UserFacingError("This incubatee is already with us.");
    await seatsFree(tx, p.seats, id);
    const [t] = await tx.select({ status: admTenants.status }).from(admTenants).where(eq(admTenants.id, id));
    if (t.status === "ENDED") await setTenantStatus(tx as unknown as DB, me.id, id, "ACTIVE", why);
    await tx.update(incProfiles).set({ status: "ACTIVE", leftOn: null, leftReason: "", updatedAt: new Date() }).where(eq(incProfiles.tenantId, id));
    await incLog(tx, id, "came back", withReason("With us again.", why), me.id);
  });
}

// ---- Agreements and the deposit -----------------------------------------------------------------------------------------------

/** An agreement of an incubatee (never of one of Admin's other tenants). */
async function ownAgreement(tx: Tx, agreementId: string) {
  const [a] = uuidLike(agreementId)
    ? await tx.select({ a: admAgreements, tenant: admTenants.name, space: admSpaces.name }).from(admAgreements).innerJoin(incProfiles, eq(incProfiles.tenantId, admAgreements.tenantId)).innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId)).innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId)).where(eq(admAgreements.id, agreementId)).for("update", { of: admAgreements })
    : [];
  if (!a) throw new UserFacingError("This agreement could not be found.");
  return a;
}

/** `deposit`: the refundable security deposit in rupees as typed; empty when there is none. */
export async function addIncubateeAgreement(db: DB, me: IncUser, v: AgreementInput & { deposit: string }): Promise<string> {
  mustIncubation(me, "incubation.manage");
  const { deposit, ...agreement } = v;
  const paise = deposit.trim() ? rupees(deposit, "the security deposit") : null;
  return db.transaction(async (tx) => {
    await mustBeWithUs(tx, v.tenantId);
    const { id } = await addAgreement(tx as unknown as DB, me.id, agreement);
    if (paise) {
      await tx.insert(incDeposits).values({ agreementId: id, amountPaise: paise, createdBy: me.id });
      await incLog(tx, v.tenantId, "deposit", `Security deposit of ${rs(paise)} to be received.`, me.id);
    }
    await incLog(tx, v.tenantId, "agreement added", `New agreement, ${formatDate(v.startsOn)} to ${formatDate(v.endsOn)}.`, me.id);
    return id;
  });
}

export async function endIncubateeAgreement(db: DB, me: IncUser, agreementId: string, endedOn: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  await db.transaction(async (tx) => {
    const { a } = await ownAgreement(tx, agreementId);
    const [w] = await tx.select({ id: incExtensions.id }).from(incExtensions).where(and(eq(incExtensions.agreementId, a.id), eq(incExtensions.status, "WAITING")));
    if (w) throw new UserFacingError("A longer stay is waiting for approval. Take it back first, or wait for the answer.");
    await endAgreement(tx as unknown as DB, me.id, a.id, endedOn, reason);
    await incLog(tx, a.tenantId, "agreement ended", withReason(`Agreement ended on ${formatDate(endedOn)}.`, reason.trim()), me.id);
  });
}

/** Sets or changes the amount to be received. Once the money is in, the amount is fixed. */
export async function setDeposit(db: DB, me: IncUser, agreementId: string, amount: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const paise = rupees(amount, "the security deposit");
  await db.transaction(async (tx) => {
    const { a } = await ownAgreement(tx, agreementId);
    const [d] = await tx.select().from(incDeposits).where(eq(incDeposits.agreementId, a.id)).for("update");
    if (d?.receivedOn) throw new UserFacingError("This deposit has been received, so its amount is fixed.");
    if (d?.amountPaise === paise) return;
    if (d) await tx.update(incDeposits).set({ amountPaise: paise, updatedAt: new Date() }).where(eq(incDeposits.id, d.id));
    else await tx.insert(incDeposits).values({ agreementId: a.id, amountPaise: paise, createdBy: me.id });
    await incLog(tx, a.tenantId, "deposit", d ? `Security deposit changed from ${rs(d.amountPaise)} to ${rs(paise)}.` : `Security deposit of ${rs(paise)} to be received.`, me.id);
  });
}

async function lockDeposit(tx: Tx, agreementId: string) {
  const ag = await ownAgreement(tx, agreementId);
  const [d] = await tx.select().from(incDeposits).where(eq(incDeposits.agreementId, ag.a.id)).for("update");
  if (!d) throw new UserFacingError("This agreement has no security deposit.");
  return { ...ag, d };
}

export async function receiveDeposit(db: DB, me: IncUser, agreementId: string, v: { on: string; mode: string; reference: string }): Promise<void> {
  const set = { receivedOn: pastDay(v.on, "the day the deposit was received"), receivedMode: mode(v.mode), receivedRef: words(v.reference, 80, "the reference") };
  await db.transaction(async (tx) => {
    const { a, d } = await lockDeposit(tx, agreementId);
    if (d.receivedOn) throw new UserFacingError("This deposit was already received.");
    await tx.update(incDeposits).set({ ...set, updatedAt: new Date() }).where(eq(incDeposits.id, d.id));
    await incLog(tx, a.tenantId, "deposit received", `Security deposit of ${rs(d.amountPaise)} received on ${formatDate(set.receivedOn)}, ${set.receivedMode}${set.receivedRef ? ` ${set.receivedRef}` : ""}.`, me.id);
  });
}

/** A receipt recorded by mistake is taken back with a reason; one that was refunded stays. */
export async function undoDepositReceipt(db: DB, me: IncUser, agreementId: string, reason: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const { a, d } = await lockDeposit(tx, agreementId);
    if (!d.receivedOn) throw new UserFacingError("This deposit has not been received.");
    if (d.refundedOn) throw new UserFacingError("This deposit is already settled.");
    await tx.update(incDeposits).set({ receivedOn: null, receivedMode: "", receivedRef: "", updatedAt: new Date() }).where(eq(incDeposits.id, d.id));
    await incLog(tx, a.tenantId, "deposit receipt undone", withReason(`The receipt of ${formatDate(d.receivedOn)} was undone.`, why), me.id);
  });
}

/** The deposit goes back when the stay is over; anything kept back needs a reason, and both parts add up to the deposit. */
export async function refundDeposit(db: DB, me: IncUser, agreementId: string, v: { on: string; keep: string; keepReason: string; mode: string; reference: string }): Promise<void> {
  const on = pastDay(v.on, "the day of the refund");
  const keep = v.keep.trim() ? rupees(v.keep, "the amount kept back", true) : 0;
  const why = keep ? needReason(v.keepReason) : "";
  const ref = words(v.reference, 80, "the reference");
  await db.transaction(async (tx) => {
    const { a, d } = await lockDeposit(tx, agreementId);
    if (!d.receivedOn) throw new UserFacingError("This deposit has not been received yet.");
    if (d.refundedOn) throw new UserFacingError("This deposit is already settled.");
    if (a.status !== "ENDED" && a.endsOn >= todayInIndia()) throw new UserFacingError("The agreement is still running. End it first, then refund the deposit.");
    if (on < d.receivedOn) throw new UserFacingError("The refund cannot be before the day the deposit was received.");
    if (keep > d.amountPaise) throw new UserFacingError(`The amount kept back cannot be more than the deposit, ${rs(d.amountPaise)}.`);
    const back = d.amountPaise - keep;
    const how = back ? mode(v.mode) : "";
    await tx.update(incDeposits).set({ refundedOn: on, refundPaise: back, deductPaise: keep, deductReason: why, refundMode: how, refundRef: ref, updatedAt: new Date() }).where(eq(incDeposits.id, d.id));
    const text = `Security deposit settled on ${formatDate(on)}: ${rs(back)} refunded${how ? `, ${how}${ref ? ` ${ref}` : ""}` : ""}${keep ? `, ${rs(keep)} kept back` : ""}.`;
    await incLog(tx, a.tenantId, "deposit settled", why ? withReason(text, why) : text, me.id);
  });
}

// ---- A longer stay (approval table, row 20) -----------------------------------------------------------------------------------

async function spaceClash(tx: Tx, a: typeof admAgreements.$inferSelect, newEndsOn: string): Promise<string | null> {
  const others = await tx.select({ o: admAgreements, tenant: admTenants.name }).from(admAgreements).innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId)).where(and(eq(admAgreements.spaceId, a.spaceId), ne(admAgreements.id, a.id)));
  const hit = others.find(({ o }) => rangesOverlap(a.startsOn, newEndsOn, o.startsOn, o.status === "ENDED" && o.endedOn ? o.endedOn : o.endsOn));
  return hit ? `The space is let to ${hit.tenant} from ${formatDate(hit.o.startsOn)}, so the stay cannot run to ${formatDate(newEndsOn)}.` : null;
}

export async function askExtension(db: DB, me: IncUser, agreementId: string, months: number, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  if (!Number.isInteger(months) || months < 1 || months > 60) throw new UserFacingError("Please write the longer stay in whole months, from 1 to 60.");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const { a, tenant, space } = await ownAgreement(tx, agreementId);
    if (a.status !== "ACTIVE") throw new UserFacingError("This agreement has ended, so the stay cannot be made longer. Add a new agreement.");
    const [w] = await tx.select({ id: incExtensions.id }).from(incExtensions).where(and(eq(incExtensions.agreementId, a.id), eq(incExtensions.status, "WAITING")));
    if (w) throw new UserFacingError("A longer stay is already waiting for approval.");
    const newEndsOn = monthsLater(a.endsOn, months);
    const clash = await spaceClash(tx, a, newEndsOn);
    if (clash) throw new UserFacingError(clash);
    const [x] = await tx.insert(incExtensions).values({ agreementId: a.id, months, oldEndsOn: a.endsOn, newEndsOn, reason: why, requestedBy: me.id }).returning({ id: incExtensions.id });
    const flow = await raiseFlow(tx, {
      ruleKey: EXTENSION_RULE, subjectKind: EXTENSION_SUBJECT, subjectId: x.id, subjectLabel: `Longer stay: ${tenant}, ${space}`, link: `/incubation/${a.tenantId}`, deptCode: INC,
      summary: `${tenant} stays in ${space} for ${months} more month${months === 1 ? "" : "s"}: from ${formatDate(a.endsOn)} to ${formatDate(newEndsOn)}, at the same rent`,
      reason: why, requestedBy: me.id,
      // Who may ask is the module's right (incubation.manage); the table still says who approves.
      checkRequester: false,
    });
    await tx.update(incExtensions).set({ flowRequestId: flow.id }).where(eq(incExtensions.id, x.id));
    await incLog(tx, a.tenantId, "longer stay asked", withReason(`Asked for ${months} more month${months === 1 ? "" : "s"}, to ${formatDate(newEndsOn)}. Waiting for approval.`, why), me.id);
  });
}

export async function takeBackExtension(db: DB, me: IncUser, id: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const [x] = uuidLike(id) ? await db.select().from(incExtensions).where(eq(incExtensions.id, id)) : [];
  if (!x || x.status !== "WAITING" || !x.flowRequestId) throw new UserFacingError("This longer stay is not waiting for approval.");
  await cancelFlow(db, x.flowRequestId, me.id, needReason(reason));
}

/** Just before the final approval: what was asked must still be possible. */
export async function extensionBeforeFinal(tx: Tx, req: FlowRequest): Promise<void> {
  const [x] = await tx.select().from(incExtensions).where(eq(incExtensions.id, req.subjectId!));
  if (!x || x.status !== "WAITING") throw new UserFacingError("This longer stay is not waiting for approval any more.");
  const { a } = await ownAgreement(tx, x.agreementId);
  if (a.status !== "ACTIVE" || a.endsOn !== x.oldEndsOn) throw new UserFacingError("The agreement has changed since this was asked. Please refuse this request, so a new one can be made.");
  const clash = await spaceClash(tx, a, x.newEndsOn);
  if (clash) throw new UserFacingError(clash);
}

export async function extensionDecided(tx: Tx, req: FlowRequest, how: "APPROVED" | "REJECTED" | "CANCELLED"): Promise<void> {
  const [x] = await tx.select().from(incExtensions).where(eq(incExtensions.id, req.subjectId!)).for("update");
  if (!x || x.status !== "WAITING") return;
  const { a, space } = await ownAgreement(tx, x.agreementId);
  await tx.update(incExtensions).set({ status: how, decidedAt: new Date() }).where(eq(incExtensions.id, x.id));
  if (how !== "APPROVED") return incLog(tx, a.tenantId, "longer stay", `The longer stay was ${how === "REJECTED" ? "refused" : "taken back"}. The agreement still ends on ${formatDate(a.endsOn)}.`, null);
  // The rent and the electricity in force at the end carry on; the "about to end" reminders start again for the new date.
  await tx.update(admAgreements).set({ endsOn: x.newEndsOn, reminderFirstAt: null, reminderSecondAt: null, updatedAt: new Date() }).where(eq(admAgreements.id, a.id));
  await tx.update(admAgreementPeriods).set({ toDate: x.newEndsOn }).where(and(eq(admAgreementPeriods.agreementId, a.id), eq(admAgreementPeriods.toDate, x.oldEndsOn)));
  await tx.update(admElectricityTerms).set({ toDate: x.newEndsOn }).where(and(eq(admElectricityTerms.agreementId, a.id), eq(admElectricityTerms.toDate, x.oldEndsOn)));
  const text = `Longer stay approved: the agreement for ${space} now ends on ${formatDate(x.newEndsOn)} (was ${formatDate(x.oldEndsOn)}).`;
  await admLog(tx, { kind: "agreement", id: a.id }, "extended", text, null);
  await incLog(tx, a.tenantId, "longer stay", text, null);
}

// ---- Rent bills ---------------------------------------------------------------------------------------------------------------

/** The month's draft rent bills of the incubatees, by Admin's own bill maker. */
export async function makeIncubateeDrafts(db: DB, me: IncUser, month: string): Promise<DraftRun> {
  mustIncubation(me, "incubation.manage");
  const b = await incBillSettings(db);
  if (!b.billedHere) throw new UserFacingError(`${b.entityName} bills the incubatees, so no draft is made here (Settings > Incubation).`);
  return makeRentDrafts(db, me.id, { month, party: "INCUBATEE", tagName: INCUBATEE_TAG, settings: b.settings });
}

// ---- Service requests ---------------------------------------------------------------------------------------------------------

async function tellHeads(tx: Tx, r: { id: string; number: string; deptCode: string }, name: string, category: string) {
  const people = await headsOf(tx, r.deptCode);
  await sendNotices(tx as unknown as DB, INC_NOTICE_KIND, people.map((userId) => ({ userId, title: `${name} asks for: ${category}`, body: `Service request ${r.number}.`, link: `/incubation/requests?open=${r.id}`, key: `request:${r.id}:${r.deptCode}` })));
}

async function pickCategory(tx: Tx, id: number) {
  const [c] = await tx.select().from(incCategories).where(eq(incCategories.id, id));
  if (!c || !c.isActive) throw new UserFacingError("Please choose what they need from the list.");
  return c;
}

export async function addRequest(db: DB, me: IncUser, v: { tenantId: string; categoryId: number; details: string }): Promise<string> {
  mustIncubation(me, "incubation.manage");
  const details = words(v.details, 2000, "what they need", true);
  return db.transaction(async (tx) => {
    await mustBeWithUs(tx, v.tenantId);
    const c = await pickCategory(tx, v.categoryId);
    const [t] = await tx.select({ name: admTenants.name }).from(admTenants).where(eq(admTenants.id, v.tenantId));
    const [r] = await tx.insert(incRequests).values({ number: await nextRequestNumber(tx, todayInIndia()), tenantId: v.tenantId, categoryId: c.id, deptCode: c.deptCode, details, createdBy: me.id }).returning();
    await incLog(tx, v.tenantId, "request", `Service request ${r.number} (${c.name}) sent to ${await deptName(tx, c.deptCode)}.`, me.id);
    await tellHeads(tx, r, t.name, c.name);
    return r.id;
  });
}

async function lockRequest(tx: Tx, me: IncUser, id: string) {
  const [r] = uuidLike(id) ? await tx.select().from(incRequests).where(eq(incRequests.id, id)).for("update") : [];
  // The same answer for "not there" and "not yours", so nobody learns what other departments were asked.
  if (!r || !canWorkRequest(me, r.deptCode)) throw new UserFacingError("This service request could not be found.");
  if (r.status === "DONE" || r.status === "CANCELLED") throw new UserFacingError("This service request is already closed.");
  return r;
}

export async function moveRequest(db: DB, me: IncUser, id: string, to: "IN_PROGRESS" | "DONE" | "CANCELLED", note: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await lockRequest(tx, me, id);
    if (r.status === to) return;
    if (to === "CANCELLED") mustIncubation(me, "incubation.manage");
    const outcome = to === "IN_PROGRESS" ? "" : to === "DONE" ? words(note, 1000, "what was done", true) : needReason(note);
    await tx.update(incRequests).set({ status: to, outcome, closedAt: to === "IN_PROGRESS" ? null : new Date(), updatedAt: new Date() }).where(eq(incRequests.id, r.id));
    await incLog(tx, r.tenantId, "request", `Service request ${r.number}: ${to === "IN_PROGRESS" ? "being worked on" : to === "DONE" ? `done. ${outcome}` : withReason("cancelled.", outcome)}`, me.id);
    if (to !== "DONE") return;
    const people = new Set([...(r.createdBy ? [r.createdBy] : []), ...(await headsOf(tx, INC))]);
    people.delete(me.id);
    await sendNotices(tx as unknown as DB, INC_NOTICE_KIND, [...people].map((userId) => ({ userId, title: `Service request ${r.number} is done`, body: outcome, link: `/incubation/${r.tenantId}`, key: `request-done:${r.id}` })));
  });
}

/** Sent to the wrong department: Incubation gives it another category, and that department's head is told. */
export async function resendRequest(db: DB, me: IncUser, id: string, categoryId: number): Promise<void> {
  mustIncubation(me, "incubation.manage");
  await db.transaction(async (tx) => {
    const r = await lockRequest(tx, me, id);
    const c = await pickCategory(tx, categoryId);
    if (c.id === r.categoryId && c.deptCode === r.deptCode) return;
    await tx.update(incRequests).set({ categoryId: c.id, deptCode: c.deptCode, status: "OPEN", updatedAt: new Date() }).where(eq(incRequests.id, r.id));
    const [t] = await tx.select({ name: admTenants.name }).from(admTenants).where(eq(admTenants.id, r.tenantId));
    await incLog(tx, r.tenantId, "request", `Service request ${r.number} changed to ${c.name} and sent to ${await deptName(tx, c.deptCode)}.`, me.id);
    await tellHeads(tx, { ...r, deptCode: c.deptCode }, t.name, c.name);
  });
}

// ---- Settings -----------------------------------------------------------------------------------------------------------------

const deptExists = async (tx: Tx, code: string) => (await tx.select({ c: departments.code }).from(departments).where(eq(departments.code, code))).length > 0;

function moreSettings(v: { seatsTotal: string; stayMonths: string; fee: string; feeGstPct: string; feeHsnSac: string; juryCriteria: string; feedbackQuestions: string }) {
  const whole = (t: string, max: number, what: string) => { if (!/^\d{1,5}$/.test(t) || Number(t) > max) throw new UserFacingError(`Please write ${what} as a whole number up to ${max}.`); return Number(t); };
  const list = (typed: string, what: string) => {
    const lines = typed.split("\n").map((s) => s.trim()).filter(Boolean);
    if (!lines.length || lines.length > 10 || lines.some((s) => s.length > 120)) throw new UserFacingError(`Please write 1 to 10 ${what}, one on each line, each under 120 letters.`);
    if (new Set(lines.map((s) => s.toLowerCase())).size !== lines.length) throw new UserFacingError(`One of the ${what} is there twice.`);
    return lines;
  };
  const pct = v.feeGstPct.trim();
  if (pct && !(/^\d{1,3}(\.\d{1,2})?$/.test(pct) && Number(pct) <= 100)) throw new UserFacingError("The GST rate is a number from 0 to 100.");
  const code = v.feeHsnSac.trim();
  if (code && !/^\d{4,8}$/.test(code)) throw new UserFacingError("The HSN/SAC code has 4 to 8 digits.");
  const stayMonths = whole(v.stayMonths.trim(), 120, "the usual stay in months");
  if (!stayMonths) throw new UserFacingError("The usual stay is at least one month.");
  return { seatsTotal: v.seatsTotal.trim() ? whole(v.seatsTotal.trim(), 10000, "the seats") : null, stayMonths, feePaise: v.fee.trim() ? rupees(v.fee, "the registration fee") : null, feeGstPct: pct || null, feeHsnSac: code, juryCriteria: list(v.juryCriteria, "points for the jury"), feedbackQuestions: list(v.feedbackQuestions, "feedback questions") };
}

export async function saveIncSettings(db: DB, me: IncUser, v: { entityName: string; billedHere: boolean; billDeptCode: string; stages: string; seatsTotal: string; stayMonths: string; fee: string; feeGstPct: string; feeHsnSac: string; juryCriteria: string; feedbackQuestions: string }): Promise<void> {
  const stages = [...new Set(v.stages.split("\n").map((s) => s.trim()).filter(Boolean))];
  if (!stages.length || stages.length > 20 || stages.some((s) => s.length > 60)) throw new UserFacingError("Please write 1 to 20 stages, one on each line, each under 60 letters.");
  const set = { entityName: words(v.entityName, 120, "who bills the incubatees", !v.billedHere), billedHere: !!v.billedHere, billDeptCode: v.billDeptCode, stages, ...moreSettings(v) };
  await db.transaction(async (tx) => {
    if (!(await deptExists(tx, set.billDeptCode))) throw new UserFacingError("Please choose the department from the list.");
    const cur = await getIncSettings(tx);
    const changes: string[] = [];
    if (cur.entityName !== set.entityName) changes.push(`billed by ${set.entityName || "the institute itself"} (was ${await billingEntity(tx)})`);
    if (cur.billedHere !== set.billedHere) changes.push(set.billedHere ? "rent bills are made in the ERP" : "rent bills are not made in the ERP");
    if (cur.billDeptCode !== set.billDeptCode) changes.push(`bills under ${await deptName(tx, set.billDeptCode)} (was ${await deptName(tx, cur.billDeptCode)})`);
    if (JSON.stringify(cur.stages) !== JSON.stringify(stages)) changes.push(`stages: ${stages.join(", ")}`);
    const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
    if (!same(cur.seatsTotal, set.seatsTotal)) changes.push(`seats of the centre: ${set.seatsTotal ?? "not counted"} (was ${cur.seatsTotal ?? "not counted"})`);
    if (cur.stayMonths !== set.stayMonths) changes.push(`usual stay: ${set.stayMonths} months (was ${cur.stayMonths})`);
    if (!same(cur.feePaise, set.feePaise)) changes.push(`registration fee: ${set.feePaise ? rs(set.feePaise) : "none"} (was ${cur.feePaise ? rs(cur.feePaise) : "none"})`);
    if (!same(cur.feeGstPct == null ? null : Number(cur.feeGstPct), set.feeGstPct == null ? null : Number(set.feeGstPct))) changes.push(`GST on the registration fee: ${set.feeGstPct == null ? "empty" : `${Number(set.feeGstPct)}%`} (was ${cur.feeGstPct == null ? "empty" : `${Number(cur.feeGstPct)}%`})`);
    if (cur.feeHsnSac !== set.feeHsnSac) changes.push(`HSN/SAC of the registration fee: ${set.feeHsnSac || "empty"} (was ${cur.feeHsnSac || "empty"})`);
    if (JSON.stringify(cur.juryCriteria) !== JSON.stringify(set.juryCriteria)) changes.push(`the jury marks: ${set.juryCriteria.join(", ")}`);
    if (JSON.stringify(cur.feedbackQuestions) !== JSON.stringify(set.feedbackQuestions)) changes.push(`feedback questions: ${set.feedbackQuestions.join(", ")}`);
    if (!changes.length) return;
    await tx.update(incSettings).set({ ...set, updatedAt: new Date() }).where(eq(incSettings.id, 1));
    await incLog(tx, "settings", "changed", `Changed: ${changes.join("; ")}.`, me.id);
  });
}

export async function saveCategory(db: DB, me: IncUser, id: number | null, v: { name: string; deptCode: string; isActive: boolean }): Promise<void> {
  const set = { name: words(v.name, 80, "the name", true), deptCode: v.deptCode, isActive: !!v.isActive };
  await db.transaction(async (tx) => {
    if (!(await deptExists(tx, set.deptCode))) throw new UserFacingError("Please choose the department from the list.");
    const all = await tx.select().from(incCategories).orderBy(desc(incCategories.id));
    if (all.some((c) => c.id !== id && c.name.toLowerCase() === set.name.toLowerCase())) throw new UserFacingError("This name is already in the list.");
    const cur = all.find((c) => c.id === id);
    if (id !== null && !cur) throw new UserFacingError("This line could not be found.");
    if (cur && cur.name === set.name && cur.deptCode === set.deptCode && cur.isActive === set.isActive) return;
    if (cur) await tx.update(incCategories).set(set).where(eq(incCategories.id, cur.id));
    else await tx.insert(incCategories).values(set);
    await incLog(tx, "settings", "service list", `${cur ? "Changed" : "Added"} the service ${set.name}: goes to ${await deptName(tx, set.deptCode)}${set.isActive ? "" : ", switched off"}.`, me.id);
  });
}

export { incubationPeople };
