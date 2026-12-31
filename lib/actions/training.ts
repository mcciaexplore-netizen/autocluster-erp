"use server";

/** Skill Development (Module 10). The right is checked here; that it is held in the Skill Development department is checked in the writers. */
import { z } from "zod";
import { db } from "@/db";
import "@/db/flow-hooks";
import { billRegistrations, recordTrainingReceipt } from "@/db/training-billing";
import { addProgrammeFiles, holdHall, releaseHall, removeProgrammeFile } from "@/db/training-hall";
import { cancelProgramme, cancelRegistration, createProgramme, giveCertificates, register, saveAttendance, saveCommitteeMember, saveFaculty, saveFeedback, saveTrnSettings, sendProgramme, takeBackProgramme, updateProgramme, updateRegistration } from "@/db/training-writer";
import { UserFacingError } from "@/db/quote-writer";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { switchedOffModules } from "@/lib/module-switches";

const M = { module: "training" } as const;
const text = z.string().max(5000);
const realDay = day.refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, { message: "This date does not exist. Please check it." });

const programme = z.object({ kind: z.enum(["TRAINING", "VISIT", "AWARENESS"]), title: text, description: text, startsOn: realDay, endsOn: realDay, timing: text, venue: text, seats: z.number({ message: "Please write the number of seats as a whole number, 1 or more." }), fee: text, receiptOnly: z.boolean(), gstApplies: z.boolean(), facultyIds: z.array(uuid).max(50) });
const person = z.object({ name: text, phone: text, email: text, organisation: text, designation: text, fee: text.nullable(), feeReason: text });

export async function createProgrammeAction(data: unknown) {
  return runAction("training.manage", async (me) => ({ id: await createProgramme(db, me, programme.parse(data)) }), M);
}
export async function updateProgrammeAction(id: string, data: unknown, reason: string) {
  return runAction("training.manage", (me) => updateProgramme(db, me, uuid.parse(id), programme.parse(data), text.parse(reason)), M);
}
export async function sendProgrammeAction(id: string, note: string) {
  return runAction("training.manage", (me) => sendProgramme(db, me, uuid.parse(id), text.parse(note)), M);
}
export async function takeBackProgrammeAction(id: string, reason: string) {
  return runAction("training.manage", (me) => takeBackProgramme(db, me, uuid.parse(id), text.parse(reason)), M);
}
export async function cancelProgrammeAction(id: string, reason: string) {
  return runAction("training.manage", (me) => cancelProgramme(db, me, uuid.parse(id), text.parse(reason)), M);
}
/** Asks Admin for a hall in Venues, without charge. */
export async function holdHallAction(programmeId: string, data: unknown) {
  return runAction("training.manage", async (me) => {
    if ((await switchedOffModules()).includes("venues")) throw new UserFacingError("Venues is switched off, so a hall cannot be held.");
    const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Please choose the time.").nullable();
    return holdHall(db, me, uuid.parse(programmeId), z.object({ hallId: z.uuid({ message: "Please choose the hall." }), startTime: time, endTime: time }).parse(data));
  }, M);
}
export async function releaseHallAction(programmeId: string, reason: string) {
  return runAction("training.manage", (me) => releaseHall(db, me, uuid.parse(programmeId), text.parse(reason)), M);
}
export async function addProgrammeFilesAction(programmeId: string, fileIds: string[]) {
  return runAction("training.manage", (me) => addProgrammeFiles(db, me, uuid.parse(programmeId), z.array(uuid).max(20).parse(fileIds)), M);
}
export async function removeProgrammeFileAction(id: number) {
  return runAction("training.manage", (me) => removeProgrammeFile(db, me, z.number().int().parse(id)), M);
}
export async function registerPersonAction(programmeId: string, data: unknown) {
  return runAction("training.manage", async (me) => ({ id: await register(db, me, uuid.parse(programmeId), person.parse(data)) }), M);
}
export async function updateRegistrationAction(id: string, data: unknown) {
  return runAction("training.manage", (me) => updateRegistration(db, me, uuid.parse(id), person.parse(data)), M);
}
export async function cancelRegistrationAction(id: string, reason: string) {
  return runAction("training.manage", (me) => cancelRegistration(db, me, uuid.parse(id), text.parse(reason)), M);
}
export async function saveAttendanceAction(programmeId: string, onDay: string, presentIds: string[]) {
  return runAction("training.manage", (me) => saveAttendance(db, me, uuid.parse(programmeId), realDay.parse(onDay), z.array(uuid).max(10000).parse(presentIds)), M);
}
export async function saveFeedbackAction(registrationId: string, scores: number[], comment: string) {
  return runAction("training.manage", (me) => saveFeedback(db, me, uuid.parse(registrationId), z.array(z.number()).max(20).parse(scores), text.parse(comment)), M);
}
export async function giveCertificatesAction(programmeId: string) {
  return runAction("training.manage", async (me) => ({ given: await giveCertificates(db, me, uuid.parse(programmeId)) }), M);
}
export async function billTrainingAction(programmeId: string, registrationIds: string[], billTo: unknown) {
  return runAction("training.manage", async (me) => {
    if ((await switchedOffModules()).includes("invoicing")) throw new UserFacingError("Invoicing is switched off, so an invoice cannot be started.");
    const to = z.union([z.object({ companyId: uuid }), z.object({ person: z.object({ address: text, city: text, stateCode: z.string().max(2), pincode: z.string().max(10) }) })], { message: "Please choose who is billed." }).parse(billTo);
    return billRegistrations(db, me, uuid.parse(programmeId), z.array(uuid).max(500).parse(registrationIds), to);
  }, M);
}
export async function recordTrainingReceiptAction(registrationId: string, data: unknown) {
  return runAction("training.manage", async (me) => ({ receiptNo: await recordTrainingReceipt(db, me, uuid.parse(registrationId), z.object({ amount: text, receivedOn: realDay, mode: text, reference: text }).parse(data)) }), M);
}
/** The head of Skill Development holds no special right: the writer asks who the head is (Settings > Organisation). */
export async function saveFacultyAction(id: string | null, data: unknown) {
  return runAction("training.view", (me) => saveFaculty(db, me, id === null ? null : uuid.parse(id), z.object({ name: text, organisation: text, qualification: text, topics: text, phone: text, email: text, isActive: z.boolean() }).parse(data)), M);
}
export async function saveCommitteeMemberAction(id: number | null, data: unknown) {
  return runAction("training.manage", (me) => saveCommitteeMember(db, me, id === null ? null : z.number().int().parse(id), z.object({ name: text, role: text, isActive: z.boolean() }).parse(data)), M);
}
export async function saveTrainingSettingsAction(data: unknown) {
  return runAction("training.settings", (me) => saveTrnSettings(db, me, z.object({ questions: text, sacCode: text, gstPct: z.number({ message: "The GST rate is a number from 0 to 100." }), minAttendancePct: z.number({ message: "The smallest attendance is a whole number from 0 to 100." }), certificateTitle: text, certificateText: text, signatoryName: text, signatoryTitle: text }).parse(data)), M);
}
