"use server";

/** Incubation (Module 10): the enquiry, the jury, joining and its fee, mentors, requirements, sessions, services used, alumni and feedback. */
import { z } from "zod";
import { db } from "@/db";
import { billFee, cancelRound, decideApplicant, joinApplicant, receiveFee, refundFee, saveApplicant, saveJuryPresent, saveRound, setFee, withdrawApplicant } from "@/db/incubation-apply";
import { addIncFeedback, addNeed, addUsage, askSession, closeNeed, commentNeed, declineSession, endMentor, linkMentor, programmeForSession, removeUsage, saveAlumni, saveDiscount, savePerson, withdrawSession } from "@/db/incubation-support";
import { UserFacingError } from "@/db/quote-writer";
import { incubateeInput } from "@/lib/actions/incubation-input";
import { runAction, uuid } from "@/lib/actions/run-action";
import { programmeInput } from "@/lib/actions/training-input";
import { switchedOffModules } from "@/lib/module-switches";

const M = { module: "incubation" } as const;
const text = z.string().max(5000);
const lineId = z.number().int();

export async function saveApplicantAction(id: string | null, data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await saveApplicant(db, me, id === null ? null : uuid.parse(id), z.object({ name: text, contactName: text, phone: text, email: text, founders: text, sector: text, stage: text, about: text, askedOn: text }).parse(data)) }), M);
}
export async function withdrawApplicantAction(id: string, back: boolean, reason: string) {
  return runAction("incubation.manage", (me) => withdrawApplicant(db, me, uuid.parse(id), z.boolean().parse(back), text.parse(reason)), M);
}
export async function joinApplicantAction(id: string, data: unknown, fee: string) {
  return runAction("incubation.manage", async (me) => ({ id: await joinApplicant(db, me, uuid.parse(id), incubateeInput.parse(data), text.parse(fee)) }), M);
}
export async function saveRoundAction(id: string | null, data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await saveRound(db, me, id === null ? null : uuid.parse(id), z.object({ onDay: text, atTime: text, venue: text, notes: text, juryIds: z.array(lineId).max(50), applicantIds: z.array(uuid).max(100) }).parse(data)) }), M);
}
export async function cancelRoundAction(id: string, reason: string) {
  return runAction("incubation.manage", (me) => cancelRound(db, me, uuid.parse(id), text.parse(reason)), M);
}
export async function saveJuryPresentAction(id: string, present: number[]) {
  return runAction("incubation.manage", (me) => saveJuryPresent(db, me, uuid.parse(id), z.array(lineId).max(50).parse(present)), M);
}
export async function decideApplicantAction(roundId: string, applicantId: string, data: unknown) {
  return runAction("incubation.manage", (me) => decideApplicant(db, me, uuid.parse(roundId), uuid.parse(applicantId), z.object({ result: z.enum(["SELECTED", "REJECTED", "AGAIN"], { message: "Please choose what the jury decided." }), marks: z.array(z.number()).max(10), remarks: text }).parse(data)), M);
}
export async function setFeeAction(tenantId: string, amount: string) {
  return runAction("incubation.manage", (me) => setFee(db, me, uuid.parse(tenantId), text.parse(amount)), M);
}
export async function billFeeAction(tenantId: string) {
  return runAction("incubation.manage", async (me) => {
    if ((await switchedOffModules()).includes("invoicing")) throw new UserFacingError("Invoicing is switched off, so an invoice cannot be started.");
    return billFee(db, me, uuid.parse(tenantId));
  }, M);
}
export async function receiveFeeAction(tenantId: string, data: unknown) {
  return runAction("incubation.money", (me) => receiveFee(db, me, uuid.parse(tenantId), z.object({ on: text, mode: text, reference: text }).parse(data)), M);
}
export async function refundFeeAction(tenantId: string, on: string, reason: string) {
  return runAction("incubation.money", (me) => refundFee(db, me, uuid.parse(tenantId), text.parse(on), text.parse(reason)), M);
}
export async function saveIncPersonAction(id: number | null, data: unknown) {
  return runAction("incubation.manage", (me) => savePerson(db, me, id === null ? null : lineId.parse(id), z.object({ kind: z.enum(["MENTOR", "JURY"]), name: text, organisation: text, expertise: text, phone: text, email: text, isActive: z.boolean() }).parse(data)), M);
}
export async function linkMentorAction(tenantId: string, personId: number, fromDay: string, note: string) {
  return runAction("incubation.manage", (me) => linkMentor(db, me, uuid.parse(tenantId), z.number({ message: "Please choose the mentor from the list." }).int().parse(personId), text.parse(fromDay), text.parse(note)), M);
}
export async function endMentorAction(id: number, toDay: string) {
  return runAction("incubation.manage", (me) => endMentor(db, me, lineId.parse(id), text.parse(toDay)), M);
}
export async function addNeedAction(tenantId: string, data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await addNeed(db, me, uuid.parse(tenantId), z.object({ title: text, details: text, askedOn: text }).parse(data)) }), M);
}
export async function commentNeedAction(id: string, note: string, fileId: string | null) {
  return runAction("incubation.manage", (me) => commentNeed(db, me, uuid.parse(id), text.parse(note), fileId === null ? null : uuid.parse(fileId)), M);
}
export async function closeNeedAction(id: string, open: boolean, note: string) {
  return runAction("incubation.manage", (me) => closeNeed(db, me, uuid.parse(id), z.boolean().parse(open), text.parse(note)), M);
}
export async function askSessionAction(data: unknown) {
  return runAction("incubation.manage", async (me) => {
    if ((await switchedOffModules()).includes("training")) throw new UserFacingError("Skill Development is switched off, so a session cannot be asked for.");
    await askSession(db, me, z.object({ topic: text, details: text, wantedOn: text }).parse(data));
  }, M);
}
export async function withdrawSessionAction(id: string, reason: string) {
  return runAction("incubation.manage", (me) => withdrawSession(db, me, uuid.parse(id), text.parse(reason)), M);
}
/** The two answers of Skill Development. */
export async function declineSessionAction(id: string, reason: string) {
  return runAction("training.manage", (me) => declineSession(db, me, uuid.parse(id), text.parse(reason)), { module: "training" });
}
export async function programmeForSessionAction(askId: string, data: unknown) {
  return runAction("training.manage", async (me) => ({ id: await programmeForSession(db, me, uuid.parse(askId), programmeInput.parse(data)) }), { module: "training" });
}
export async function saveDiscountAction(facilityId: string, pct: string) {
  return runAction("incubation.settings", (me) => saveDiscount(db, me, uuid.parse(facilityId), text.parse(pct)), M);
}
export async function addUsageAction(tenantId: string, data: unknown) {
  return runAction("incubation.manage", (me) => addUsage(db, me, uuid.parse(tenantId), z.object({ usedOn: text, facilityId: text, service: text, qty: text, rate: text, note: text }).parse(data)), M);
}
export async function removeUsageAction(id: number, reason: string) {
  return runAction("incubation.manage", (me) => removeUsage(db, me, lineId.parse(id), text.parse(reason)), M);
}
export async function saveAlumniAction(tenantId: string, data: unknown) {
  return runAction("incubation.manage", (me) => saveAlumni(db, me, uuid.parse(tenantId), z.object({ isRunning: z.boolean(), revenue: text, employees: text, story: text, asOf: text }).parse(data)), M);
}
export async function addIncFeedbackAction(tenantId: string, data: unknown) {
  return runAction("incubation.manage", (me) => addIncFeedback(db, me, uuid.parse(tenantId), z.object({ onDay: text, scores: z.array(z.number()).max(10), comment: text }).parse(data)), M);
}
