/**
 * Skill Development (Module 10): programmes, their approval (the approval table's row 18), registrations, attendance, feedback, certificates, faculty, the
 * committee and the settings. Nothing is deleted. Billing is in db/training-billing.ts. Kept free of Next.js imports.
 */
import { and, count, eq, inArray, ne, sql } from "drizzle-orm";
import { formatDate } from "../lib/format";
import { parseRupees } from "../lib/money-input";
import { withReason } from "../lib/reason";
import { todayInIndia } from "../lib/tickets";
import { attendedEnough, datesText, daysOf, KIND_LABEL, kindLabel, parseQuestions, PAY_LABEL, type PayMethod, type ProgrammeKind, TRN_LIMIT } from "../lib/training/rules";
import { adminPeople } from "./admin-jobs";
import type { DB, Tx } from "./client";
import { cancelFlow, raiseFlow } from "./flow-writer";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { invoiceDocs, type FlowRequest } from "./schema";
import { trnAttendance, trnCommittee, trnFaculty, trnFeedback, trnProgrammeFaculty, trnProgrammes, trnRegistrations, trnSettings } from "./schema-training";
import { getTrnSettings, mayKeepFaculty, mustTraining, needReason, nextNumber, SKILL, trnLog, words, type TrnUser } from "./training-common";
import { heldHall, releaseHall } from "./training-hall";
import { liveInvoice } from "./training-invoice";
import { mustBeOpenForEntry } from "./training-late";

export const PROGRAMME_SUBJECT = "trn_programme";
export const PROGRAMME_RULE = "training_program";
const VISIT_RULE = "industrial_visit";

export const rupees = (v: string, what: string): string => {
  if (!v.trim()) return "0.00";
  const p = parseRupees(v);
  if (p == null || p < 0) throw new UserFacingError(`Please write ${what} as a number, for example 2500.`);
  if (p > 1_000_000_000) throw new UserFacingError(`Please check ${what}. It looks too large.`);
  return (p / 100).toFixed(2);
};
const rs = (v: string | number) => `Rs ${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function lockProgramme(tx: Tx, id: string) {
  const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, id)).for("update");
  if (!p) throw new UserFacingError("This programme could not be found.");
  return p;
}
async function lockRegistration(tx: Tx, id: string) {
  const [found] = await tx.select({ programmeId: trnRegistrations.programmeId }).from(trnRegistrations).where(eq(trnRegistrations.id, id));
  if (!found) throw new UserFacingError("This registration could not be found.");
  const p = await lockProgramme(tx, found.programmeId);
  const [r] = await tx.select().from(trnRegistrations).where(eq(trnRegistrations.id, id)).for("update");
  return { p, r };
}
const seatsTaken = async (tx: Tx, programmeId: string) => (await tx.select({ n: count() }).from(trnRegistrations).where(and(eq(trnRegistrations.programmeId, programmeId), eq(trnRegistrations.status, "REGISTERED"))))[0].n;
const at = (id: string) => ({ kind: "programme" as const, id });

// ---- Programmes -----------------------------------------------------------------------------------------------------------------------

export interface ProgrammeInput {
  kind: ProgrammeKind; title: string; description: string; startsOn: string; endsOn: string; timing: string; venue: string; seats: number; payMethod: PayMethod; fee: string; receiptOnly: boolean; gstApplies: boolean; facultyIds: string[];
}

function cleanProgramme(v: ProgrammeInput) {
  const title = words(v.title, TRN_LIMIT.title, "the title");
  if (v.endsOn < v.startsOn) throw new UserFacingError("The last day is before the first day.");
  if (daysOf(v.startsOn, v.endsOn).length > 366) throw new UserFacingError("A programme can run for one year at most. Please check the dates.");
  if (!Number.isInteger(v.seats) || v.seats < 1 || v.seats > 10000) throw new UserFacingError("Please write the number of seats as a whole number, 1 or more.");
  const fee = rupees(v.fee, "the fee");
  if (!(v.kind in KIND_LABEL)) throw new UserFacingError("Please choose the kind of programme.");
  if (!(v.payMethod in PAY_LABEL)) throw new UserFacingError("Please choose how the fee is paid.");
  return { payMethod: v.payMethod, kind: v.kind, title, description: words(v.description, TRN_LIMIT.text, "the description", false), startsOn: v.startsOn, endsOn: v.endsOn, timing: words(v.timing, TRN_LIMIT.timing, "the timing", false), venue: words(v.venue, TRN_LIMIT.venue, "the venue"), seats: v.seats, fee, receiptOnly: v.receiptOnly, gstApplies: v.gstApplies };
}

async function setFaculty(tx: Tx, programmeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const kept = (await tx.select({ id: trnProgrammeFaculty.facultyId }).from(trnProgrammeFaculty).where(eq(trnProgrammeFaculty.programmeId, programmeId))).map((x) => x.id);
  if (unique.length) {
    const found = await tx.select({ id: trnFaculty.id, on: trnFaculty.isActive }).from(trnFaculty).where(inArray(trnFaculty.id, unique));
    if (found.length !== unique.length || found.some((f) => !f.on && !kept.includes(f.id))) throw new UserFacingError("Please choose the faculty from the list.");
  }
  await tx.delete(trnProgrammeFaculty).where(eq(trnProgrammeFaculty.programmeId, programmeId));
  if (unique.length) await tx.insert(trnProgrammeFaculty).values(unique.map((facultyId) => ({ programmeId, facultyId })));
}

export async function createProgramme(db: DB, me: TrnUser, input: ProgrammeInput, today = todayInIndia()): Promise<string> {
  mustTraining(me, "training.manage");
  const v = cleanProgramme(input);
  return db.transaction(async (tx) => {
    const number = await nextNumber(tx, "PROGRAMME", today);
    const [p] = await tx.insert(trnProgrammes).values({ ...v, number, createdBy: me.id }).returning({ id: trnProgrammes.id });
    await setFaculty(tx, p.id, input.facultyIds);
    await trnLog(tx, at(p.id), "created", `Programme ${number} made: ${v.title}, ${datesText(v.startsOn, v.endsOn)}.`, me.id);
    return p.id;
  });
}

const FIELD: [keyof ReturnType<typeof cleanProgramme>, string][] = [["kind", "Kind"], ["title", "Title"], ["description", "Description"], ["startsOn", "First day"], ["endsOn", "Last day"], ["timing", "Timing"], ["venue", "Venue"], ["seats", "Seats"], ["payMethod", "How the fee is paid"], ["fee", "Fee"], ["receiptOnly", "Receipt only"], ["gstApplies", "GST applies"]];
const shown = (k: string, v: unknown) => (k === "kind" ? kindLabel(String(v)) : k === "payMethod" ? PAY_LABEL[v as PayMethod] : k === "startsOn" || k === "endsOn" ? formatDate(String(v)) : k === "fee" ? rs(String(v)) : typeof v === "boolean" ? (v ? "yes" : "no") : String(v) || "nothing");

/** A draft is changed freely. After approval the title, the fee and how it is billed stay as they were approved; the rest can change, with a reason. */
export async function updateProgramme(db: DB, me: TrnUser, id: string, input: ProgrammeInput, reason: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const v = cleanProgramme(input);
  await db.transaction(async (tx) => {
    const p = await lockProgramme(tx, id);
    if (p.status === "CANCELLED") throw new UserFacingError("This programme was cancelled.");
    if (p.status === "WAITING") throw new UserFacingError("This programme is waiting for approval. Take it back first to change it.");
    const changes = FIELD.filter(([k]) => String(p[k]) !== String(v[k]));
    if (p.status === "OPEN") await mustBeOpenForEntry(tx, p, today);
    if ((p.startsOn !== v.startsOn || p.endsOn !== v.endsOn) && (await heldHall(tx, p.venueBookingId))?.live) throw new UserFacingError("A hall is held for the present dates. Release the hall first, change the dates, then hold it again.");
    let why = "";
    if (p.status === "OPEN") {
      if (p.kind !== v.kind || p.title !== v.title || p.payMethod !== v.payMethod || p.fee !== v.fee || p.receiptOnly !== v.receiptOnly || p.gstApplies !== v.gstApplies) throw new UserFacingError("The kind, the title, the fee and how it is billed were approved, so they cannot change now. Cancel this programme and make a new one instead.");
      why = needReason(reason);
      if (v.seats < (await seatsTaken(tx, id))) throw new UserFacingError("More people than that are already registered.");
      const [marked] = await tx.select({ day: trnAttendance.day }).from(trnAttendance).innerJoin(trnRegistrations, eq(trnRegistrations.id, trnAttendance.registrationId)).where(and(eq(trnRegistrations.programmeId, id), sql`(${trnAttendance.day} < ${v.startsOn} or ${trnAttendance.day} > ${v.endsOn})`)).limit(1);
      if (marked) throw new UserFacingError(`Attendance is already marked for ${formatDate(marked.day)}, so the dates must include that day.`);
    }
    await tx.update(trnProgrammes).set({ ...v, updatedAt: new Date() }).where(eq(trnProgrammes.id, id));
    await setFaculty(tx, id, input.facultyIds);
    const detail = changes.length ? changes.map(([k, l]) => `${l}: ${shown(k, p[k])} to ${shown(k, v[k])}`).join("; ") : "Details saved";
    if (p.status === "OPEN" && (["startsOn", "endsOn", "timing", "venue", "seats"] as const).some((k) => p[k] !== v[k])) await tellOthers(tx, p, "changed", `Now ${datesText(v.startsOn, v.endsOn)}${v.timing ? `, ${v.timing},` : ""} at ${v.venue}, ${v.seats} seats.`, `:${Date.now()}`);
    await trnLog(tx, at(id), "changed", why ? withReason(`${detail}.`, why) : `${detail}.`, me.id);
  });
}

/** Sends a draft through the approval table: row 18 (Accounts, then the HR and Admin head), or row 19 for an industrial visit (Admin, then the AGM). */
export async function sendProgramme(db: DB, me: TrnUser, id: string, note: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction(async (tx) => {
    const p = await lockProgramme(tx, id);
    if (p.status !== "DRAFT") throw new UserFacingError("Only a draft is sent for approval.");
    await mustBeOpenForEntry(tx, p, today);
    const flow = await raiseFlow(tx, {
      ruleKey: p.kind === "VISIT" ? VISIT_RULE : PROGRAMME_RULE, subjectKind: PROGRAMME_SUBJECT, subjectId: id, subjectLabel: `${p.number}: ${p.title}`, link: `/training/${id}`, deptCode: SKILL,
      summary: `${kindLabel(p.kind)} "${p.title}" ${datesText(p.startsOn, p.endsOn)} at ${p.venue}: ${p.seats} seats, ${Number(p.fee) > 0 ? `${rs(p.fee)} ${p.payMethod === "LUMP" ? "for the whole programme" : "a person"}${p.receiptOnly ? " (receipt only)" : p.gstApplies ? " before GST" : ", no GST"}` : "free"}`,
      reason: needReason(note), requestedBy: me.id,
      // Who may ask is the module's right (training.manage); the table still says who approves.
      checkRequester: false,
    });
    await tx.update(trnProgrammes).set({ status: "WAITING", flowRequestId: flow.id, updatedAt: new Date() }).where(eq(trnProgrammes.id, id));
    await trnLog(tx, at(id), "sent for approval", withReason("Sent for approval.", note.trim()), me.id);
  });
}

export async function takeBackProgramme(db: DB, me: TrnUser, id: string, reason: string): Promise<void> {
  mustTraining(me, "training.manage");
  const [p] = await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, id));
  if (!p || p.status !== "WAITING" || !p.flowRequestId) throw new UserFacingError("This programme is not waiting for approval.");
  await cancelFlow(db, p.flowRequestId, me.id, needReason(reason));
}

/** The answer from the approval table (db/flow-hooks.ts): approved = registration is open; refused or withdrawn = a draft again. */
export async function programmeDecided(tx: Tx, req: FlowRequest, how: "approved" | "refused" | "withdrawn"): Promise<void> {
  if (!req.subjectId) return;
  const p = await lockProgramme(tx, req.subjectId);
  if (p.status !== "WAITING" || p.flowRequestId !== req.id) return;
  await tx.update(trnProgrammes).set({ status: how === "approved" ? "OPEN" : "DRAFT", updatedAt: new Date() }).where(eq(trnProgrammes.id, p.id));
  await trnLog(tx, at(p.id), how, how === "approved" ? "Approved. Registration is open." : `The approval was ${how}. The programme is a draft again.`, null);
  if (how === "approved") await tellOthers(tx, p, "approved", `${datesText(p.startsOn, p.endsOn)} at ${p.venue}, ${p.seats} seats. Please plan the room and the arrangements.`);
}

/** Row 18 of the approval table: Skill Development informs Admin. Of an industrial visit every head of department is told too. They get the facts in the notice, as they may not open the programme itself. */
async function tellOthers(tx: Tx, p: { id: string; number: string; title: string; kind: string }, what: "approved" | "changed" | "cancelled", body: string, once = "") {
  const heads = p.kind === "VISIT" ? [...(await loadDirectory(tx)).heads.values()].flat() : [];
  await sendNotices(tx, "training", [...new Set([...(await adminPeople(tx)), ...heads])].map((userId) => ({ userId, title: `${kindLabel(p.kind)} ${what}: ${p.title}`, body: `${p.number}. ${body}`, key: `${what}:${p.id}${once}` })));
}

export async function cancelProgramme(db: DB, me: TrnUser, id: string, reason: string): Promise<void> {
  mustTraining(me, "training.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const p = await lockProgramme(tx, id);
    if (p.status === "CANCELLED") throw new UserFacingError("This programme was already cancelled.");
    if (p.status === "WAITING") throw new UserFacingError("This programme is waiting for approval. Take it back first.");
    const [cert] = await tx.select({ id: trnRegistrations.id }).from(trnRegistrations).where(and(eq(trnRegistrations.programmeId, id), sql`${trnRegistrations.certificateNo} is not null`)).limit(1);
    if (cert) throw new UserFacingError("Certificates were given for this programme, so it cannot be cancelled.");
    const [bill] = await tx.select({ id: invoiceDocs.id }).from(trnRegistrations).innerJoin(invoiceDocs, eq(invoiceDocs.id, trnRegistrations.invoiceDocId)).where(and(eq(trnRegistrations.programmeId, id), ne(invoiceDocs.status, "CANCELLED"))).limit(1);
    if (bill || (await liveInvoice(tx, p.invoiceDocId))) throw new UserFacingError("This programme or people on it have invoices. Please cancel or discard those in Invoicing first.");
    await tx.update(trnProgrammes).set({ status: "CANCELLED", cancelReason: why, updatedAt: new Date() }).where(eq(trnProgrammes.id, id));
    await trnLog(tx, at(id), "cancelled", withReason("Programme cancelled.", why), me.id);
    if ((await heldHall(tx, p.venueBookingId))?.live) await releaseHall(tx, me, id, why);
    if (p.status === "OPEN") await tellOthers(tx, p, "cancelled", `It was planned for ${datesText(p.startsOn, p.endsOn)} at ${p.venue}.`);
  });
}

// ---- Registrations --------------------------------------------------------------------------------------------------------------------

export interface RegistrationInput { name: string; phone: string; email: string; organisation: string; designation: string; fee: string | null; feeReason: string }

function cleanPerson(v: RegistrationInput) {
  const name = words(v.name, TRN_LIMIT.name, "the person's name");
  const phone = words(v.phone, TRN_LIMIT.phone, "the phone number");
  if (!/^\+?[0-9 -]{8,20}$/.test(phone)) throw new UserFacingError("The phone number doesn't look right. Please check it.");
  const email = words(v.email, TRN_LIMIT.email, "the email", false).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserFacingError("The email doesn't look right. Please check it.");
  return { name, phone, email, organisation: words(v.organisation, TRN_LIMIT.short, "the organisation", false), designation: words(v.designation, TRN_LIMIT.short, "the designation", false) };
}

export async function register(db: DB, me: TrnUser, programmeId: string, input: RegistrationInput, today = todayInIndia()): Promise<string> {
  mustTraining(me, "training.manage");
  return db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.status !== "OPEN") throw new UserFacingError("Registration opens once the programme is approved.");
    await mustBeOpenForEntry(tx, p, today);
    return registerIn(tx, me, p, input);
  });
}

/** One person on a programme that is locked and open: also each row of an Excel file (db/training-import.ts). */
export async function registerIn(tx: Tx, me: TrnUser, p: typeof trnProgrammes.$inferSelect, input: RegistrationInput): Promise<string> {
  const v = cleanPerson(input);
  const programmeId = p.id;
  if ((await seatsTaken(tx, programmeId)) >= p.seats) throw new UserFacingError(`All ${p.seats} seats are taken.`);
  const [same] = await tx.select({ id: trnRegistrations.id }).from(trnRegistrations).where(and(eq(trnRegistrations.programmeId, programmeId), eq(trnRegistrations.status, "REGISTERED"), sql`lower(${trnRegistrations.name}) = ${v.name.toLowerCase()}`, eq(trnRegistrations.phone, v.phone))).limit(1);
  if (same) throw new UserFacingError(`${v.name} is already registered for this programme.`);
  const base = p.payMethod === "LUMP" ? "0.00" : p.fee; // a lump sum is billed once, not for each person
  const fee = input.fee == null || p.payMethod === "LUMP" ? base : rupees(input.fee, "the fee");
  const why = fee === base ? "" : needReason(input.feeReason);
  const [r] = await tx.insert(trnRegistrations).values({ ...v, programmeId, fee, createdBy: me.id }).returning({ id: trnRegistrations.id });
  await trnLog(tx, at(programmeId), "registered", why ? withReason(`${v.name} registered, fee ${rs(fee)} instead of ${rs(p.fee)}.`, why) : `${v.name} registered.`, me.id);
  return r.id;
}

export async function updateRegistration(db: DB, me: TrnUser, id: string, input: RegistrationInput, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const v = cleanPerson(input);
  await db.transaction(async (tx) => {
    const { p, r } = await lockRegistration(tx, id);
    if (r.status !== "REGISTERED") throw new UserFacingError("This registration was cancelled.");
    await mustBeOpenForEntry(tx, p, today);
    const fee = input.fee == null || p.payMethod === "LUMP" ? r.fee : rupees(input.fee, "the fee");
    if (r.certificateNo && r.name !== v.name) throw new UserFacingError("The certificate carries this name, so it cannot change now.");
    if (fee !== r.fee && (r.receiptNo || (await liveInvoice(tx, r.invoiceDocId)))) throw new UserFacingError("This person has already been billed, so the fee cannot change.");
    const why = fee === r.fee ? "" : needReason(input.feeReason);
    await tx.update(trnRegistrations).set({ ...v, fee }).where(eq(trnRegistrations.id, id));
    await trnLog(tx, at(p.id), "registration changed", why ? withReason(`${v.name}: fee ${rs(r.fee)} to ${rs(fee)}.`, why) : `${v.name}: details changed.`, me.id);
  });
}

export async function cancelRegistration(db: DB, me: TrnUser, id: string, reason: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const { p, r } = await lockRegistration(tx, id);
    if (r.status !== "REGISTERED") throw new UserFacingError("This registration was already cancelled.");
    await mustBeOpenForEntry(tx, p, today);
    if (r.certificateNo) throw new UserFacingError("This person has a certificate, so the registration stays.");
    if (await liveInvoice(tx, r.invoiceDocId)) throw new UserFacingError("This person is on an invoice. Please cancel or discard it in Invoicing first.");
    await tx.update(trnRegistrations).set({ status: "CANCELLED", cancelReason: why }).where(eq(trnRegistrations.id, id));
    await trnLog(tx, at(p.id), "registration cancelled", withReason(`${r.name}'s registration cancelled${r.receiptNo ? `; ${rs(r.receivedAmount ?? "0")} was received on ${r.receiptNo}` : ""}.`, why), me.id);
  });
}

// ---- Attendance, feedback, certificates -------------------------------------------------------------------------------------------------

export async function saveAttendance(db: DB, me: TrnUser, programmeId: string, day: string, presentIds: string[], today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.status !== "OPEN") throw new UserFacingError("Attendance is marked on an approved programme.");
    if (day < p.startsOn || day > p.endsOn) throw new UserFacingError("That day is not one of this programme's days.");
    if (day > today) throw new UserFacingError("Attendance can be marked on the day itself or later.");
    await mustBeOpenForEntry(tx, p, today);
    const people = await tx.select({ id: trnRegistrations.id, name: trnRegistrations.name, cert: trnRegistrations.certificateNo }).from(trnRegistrations).where(and(eq(trnRegistrations.programmeId, programmeId), eq(trnRegistrations.status, "REGISTERED")));
    if (!people.length) throw new UserFacingError("Nobody is registered yet.");
    const present = new Set(presentIds);
    if (presentIds.some((x) => !people.some((r) => r.id === x))) throw new UserFacingError("Someone on this list is no longer registered. Please refresh the page.");
    const before = new Map((await tx.select().from(trnAttendance).where(and(eq(trnAttendance.day, day), inArray(trnAttendance.registrationId, people.map((r) => r.id))))).map((a) => [a.registrationId, a.present]));
    const taken = people.find((r) => r.cert && before.get(r.id) && !present.has(r.id));
    if (taken) throw new UserFacingError(`${taken.name} already has a certificate, so this attendance cannot be taken away.`);
    const changed = people.filter((r) => before.get(r.id) !== present.has(r.id));
    if (!changed.length) return;
    await tx.insert(trnAttendance).values(changed.map((r) => ({ registrationId: r.id, day, present: present.has(r.id), markedBy: me.id }))).onConflictDoUpdate({ target: [trnAttendance.registrationId, trnAttendance.day], set: { present: sql`excluded.present`, markedBy: me.id, markedAt: new Date() } });
    const corrected = changed.filter((r) => before.has(r.id)).map((r) => `${r.name} ${present.has(r.id) ? "present" : "absent"}`);
    await trnLog(tx, at(programmeId), "attendance", `Attendance of ${formatDate(day)}: ${present.size} of ${people.length} present.${corrected.length ? ` Corrected: ${corrected.join(", ")}.` : ""}`, me.id);
  });
}

export async function saveFeedback(db: DB, me: TrnUser, registrationId: string, scores: number[], comment: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const text = words(comment, TRN_LIMIT.text, "the comment", false);
  await db.transaction(async (tx) => {
    const { p, r } = await lockRegistration(tx, registrationId);
    if (r.status !== "REGISTERED") throw new UserFacingError("This registration was cancelled.");
    await mustBeOpenForEntry(tx, p, today);
    const [came] = await tx.select({ d: trnAttendance.day }).from(trnAttendance).where(and(eq(trnAttendance.registrationId, registrationId), eq(trnAttendance.present, true))).limit(1);
    if (!came) throw new UserFacingError("Feedback is recorded for people who attended. Please mark the attendance first.");
    const [before] = await tx.select().from(trnFeedback).where(eq(trnFeedback.registrationId, registrationId));
    const questions = before ? before.answers.map((a) => a.question) : (await getTrnSettings(tx)).questions; // corrected feedback keeps the questions it was asked with
    if (scores.length !== questions.length || scores.some((s) => !Number.isInteger(s) || s < 1 || s > 5)) throw new UserFacingError("Please give every question a mark from 1 to 5.");
    const answers = questions.map((question, i) => ({ question, score: scores[i] }));
    await tx.insert(trnFeedback).values({ registrationId, answers, comment: text, recordedBy: me.id }).onConflictDoUpdate({ target: trnFeedback.registrationId, set: { answers, comment: text, recordedBy: me.id, recordedAt: new Date() } });
    const say = (a: { question: string; score: number }[]) => a.map((x) => `${x.question} ${x.score}`).join(", ");
    await trnLog(tx, at(p.id), "feedback", before ? `Feedback of ${r.name} corrected: ${say(before.answers)} to ${say(answers)}.` : `Feedback of ${r.name}: ${say(answers)}.`, me.id);
  });
}

/** Gives a certificate number to everyone who attended enough and has none yet. Once the programme has ended. */
export async function giveCertificates(db: DB, me: TrnUser, programmeId: string, today = todayInIndia()): Promise<number> {
  mustTraining(me, "training.manage");
  return db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.status !== "OPEN") throw new UserFacingError("Certificates are given for an approved programme.");
    if (p.endsOn > today) throw new UserFacingError(`Certificates are given on or after the last day, ${formatDate(p.endsOn)}.`);
    const { minAttendancePct } = await getTrnSettings(tx);
    const all = daysOf(p.startsOn, p.endsOn).length;
    const rows = await tx
      .select({ id: trnRegistrations.id, name: trnRegistrations.name, days: sql<number>`(select count(*)::int from trn_attendance a where a.registration_id = ${trnRegistrations.id} and a.present)` })
      .from(trnRegistrations)
      .where(and(eq(trnRegistrations.programmeId, programmeId), eq(trnRegistrations.status, "REGISTERED"), sql`${trnRegistrations.certificateNo} is null`))
      .orderBy(trnRegistrations.createdAt);
    const due = rows.filter((r) => attendedEnough(r.days, all, minAttendancePct));
    if (!due.length) throw new UserFacingError("Nobody is waiting for a certificate. People who attended enough days get one.");
    for (const r of due) await tx.update(trnRegistrations).set({ certificateNo: await nextNumber(tx, "CERTIFICATE", today), certificateOn: today }).where(eq(trnRegistrations.id, r.id));
    await trnLog(tx, at(programmeId), "certificates", `Certificates given to ${due.map((r) => r.name).join(", ")}.`, me.id);
    return due.length;
  });
}

// ---- Faculty, committee, settings -------------------------------------------------------------------------------------------------------

export interface FacultyInput { name: string; organisation: string; qualification: string; topics: string; phone: string; email: string; isActive: boolean }

export async function saveFaculty(db: DB, me: TrnUser, id: string | null, input: FacultyInput): Promise<void> {
  if (!(await mayKeepFaculty(db, me))) throw new UserFacingError("The head of Skill Development registers the faculty.");
  const L = TRN_LIMIT;
  const email = words(input.email, L.email, "the email", false).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserFacingError("The email doesn't look right. Please check it.");
  const v = { name: words(input.name, L.name, "the name"), organisation: words(input.organisation, L.short, "the organisation", false), qualification: words(input.qualification, L.short, "the qualification", false), topics: words(input.topics, L.text, "the topics", false), phone: words(input.phone, L.phone, "the phone number", false), email, isActive: input.isActive };
  await db.transaction(async (tx) => {
    if (id) {
      const r = await tx.update(trnFaculty).set({ ...v, updatedAt: new Date() }).where(eq(trnFaculty.id, id)).returning({ id: trnFaculty.id });
      if (!r.length) throw new UserFacingError("This faculty member could not be found.");
      await trnLog(tx, { kind: "faculty", id }, "changed", `Faculty member ${v.name} ${v.isActive ? "changed" : "switched off"}.`, me.id);
    } else {
      const [r] = await tx.insert(trnFaculty).values({ ...v, createdBy: me.id }).returning({ id: trnFaculty.id });
      await trnLog(tx, { kind: "faculty", id: r.id }, "registered", `Faculty member ${v.name} registered.`, me.id);
    }
  });
}

export async function saveCommitteeMember(db: DB, me: TrnUser, id: number | null, input: { name: string; role: string; isActive: boolean }): Promise<void> {
  mustTraining(me, "training.manage");
  const v = { name: words(input.name, TRN_LIMIT.name, "the name"), role: words(input.role, TRN_LIMIT.short, "the role"), isActive: input.isActive };
  await db.transaction(async (tx) => {
    const [r] = id == null ? await tx.insert(trnCommittee).values(v).returning({ id: trnCommittee.id }) : await tx.update(trnCommittee).set(v).where(eq(trnCommittee.id, id)).returning({ id: trnCommittee.id });
    if (!r) throw new UserFacingError("This committee member could not be found.");
    await trnLog(tx, { kind: "committee", id: String(r.id) }, id == null ? "added" : "changed", `Committee: ${v.name}, ${v.role}${v.isActive ? "" : " (no longer a member)"}.`, me.id);
  });
}

export interface TrnSettingsInput { questions: string; trainerQuestions: string; lateDays: number; sacCode: string; gstPct: number; minAttendancePct: number; certificateTitle: string; certificateText: string; signatoryName: string; signatoryTitle: string }

export async function saveTrnSettings(db: DB, me: TrnUser, input: TrnSettingsInput): Promise<void> {
  mustTraining(me, "training.settings");
  const q = parseQuestions(input.questions);
  if (!q.ok) throw new UserFacingError(q.message);
  const tq = parseQuestions(input.trainerQuestions);
  if (!tq.ok) throw new UserFacingError(tq.message);
  if (!Number.isInteger(input.lateDays) || input.lateDays < 0 || input.lateDays > 365) throw new UserFacingError("The days for late entries are a whole number from 0 to 365.");
  const sacCode = input.sacCode.trim();
  if (!/^99\d{2,4}$/.test(sacCode)) throw new UserFacingError("A SAC code is 4 to 6 digits and starts with 99, for example 999293.");
  if (!(input.gstPct >= 0 && input.gstPct <= 100)) throw new UserFacingError("The GST rate is a number from 0 to 100.");
  if (!Number.isInteger(input.minAttendancePct) || input.minAttendancePct < 0 || input.minAttendancePct > 100) throw new UserFacingError("The smallest attendance is a whole number from 0 to 100.");
  const certificateText = words(input.certificateText, 600, "the words of the certificate");
  if (!certificateText.includes("{name}")) throw new UserFacingError("The words of the certificate need {name}, where the person's name is printed.");
  const v = { questions: q.questions, trainerQuestions: tq.questions, lateDays: input.lateDays, sacCode, gstPct: input.gstPct.toFixed(2), minAttendancePct: input.minAttendancePct, certificateTitle: words(input.certificateTitle, 100, "the title of the certificate"), certificateText, signatoryName: words(input.signatoryName, TRN_LIMIT.name, "the signatory's name", false), signatoryTitle: words(input.signatoryTitle, TRN_LIMIT.name, "the signatory's title", false) };
  await db.transaction(async (tx) => {
    const b = await getTrnSettings(tx);
    const names: Record<keyof typeof v, string> = { questions: "Feedback questions", trainerQuestions: "Trainer's feedback questions", lateDays: "Days for late entries", sacCode: "SAC code", gstPct: "GST rate", minAttendancePct: "Smallest attendance", certificateTitle: "Certificate title", certificateText: "Certificate words", signatoryName: "Signatory", signatoryTitle: "Signatory's title" };
    const s = (x: unknown) => (Array.isArray(x) ? x.join(", ") : String(x)) || "nothing";
    const changes = (Object.keys(v) as (keyof typeof v)[]).filter((k) => s(b[k]) !== s(v[k]));
    if (!changes.length) return;
    await tx.update(trnSettings).set({ ...v, updatedAt: new Date() }).where(eq(trnSettings.id, 1));
    await trnLog(tx, { kind: "settings", id: "1" }, "changed", changes.map((k) => `${names[k]}: ${s(b[k])} to ${s(v[k])}`).join("; "), me.id);
  });
}
