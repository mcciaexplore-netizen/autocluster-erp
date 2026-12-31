"use server";

/** Incubation (Module 10). The right is checked here; that it is held in the right department is checked in the writers. */
import { z } from "zod";
import { db } from "@/db";
import "@/db/flow-hooks";
import { addIncubateeAgreement, addRequest, askExtension, bringBackIncubatee, closeIncubatee, endIncubateeAgreement, makeIncubateeDrafts, moveRequest, receiveDeposit, refundDeposit, resendRequest, saveCategory, saveIncSettings, saveIncubatee, setDeposit, takeBackExtension, undoDepositReceipt } from "@/db/incubation-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { switchedOffModules } from "@/lib/module-switches";

const M = { module: "incubation" } as const;
const text = z.string().max(5000);
const incubatee = z.object({ name: text, contactName: text, phone: text, email: text, pan: text, gstin: text, address: text, founders: text, sector: text, stage: text, startupNo: text, about: text, mentor: text, joinedOn: text });

export async function saveIncubateeAction(id: string | null, data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await saveIncubatee(db, me, id === null ? null : uuid.parse(id), incubatee.parse(data)) }), M);
}
export async function closeIncubateeAction(id: string, how: string, leftOn: string, reason: string) {
  return runAction("incubation.manage", (me) => closeIncubatee(db, me, uuid.parse(id), z.enum(["GRADUATED", "LEFT"], { message: "Please choose Graduated or Left." }).parse(how), text.parse(leftOn), text.parse(reason)), M);
}
export async function bringBackIncubateeAction(id: string, reason: string) {
  return runAction("incubation.manage", (me) => bringBackIncubatee(db, me, uuid.parse(id), text.parse(reason)), M);
}
export async function addIncubateeAgreementAction(data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await addIncubateeAgreement(db, me, z.object({ tenantId: uuid, spaceId: text, agreementNo: text, startsOn: text, endsOn: text, areaSqFt: text, monthlyRent: text, fileId: uuid.nullable(), notes: text, deposit: text }).parse(data)) }), M);
}
export async function endIncubateeAgreementAction(agreementId: string, endedOn: string, reason: string) {
  return runAction("incubation.manage", (me) => endIncubateeAgreement(db, me, uuid.parse(agreementId), text.parse(endedOn), text.parse(reason)), M);
}
export async function setDepositAction(agreementId: string, amount: string) {
  return runAction("incubation.manage", (me) => setDeposit(db, me, uuid.parse(agreementId), text.parse(amount)), M);
}
export async function receiveDepositAction(agreementId: string, data: unknown) {
  return runAction("incubation.money", (me) => receiveDeposit(db, me, uuid.parse(agreementId), z.object({ on: text, mode: text, reference: text }).parse(data)), M);
}
export async function undoDepositReceiptAction(agreementId: string, reason: string) {
  return runAction("incubation.money", (me) => undoDepositReceipt(db, me, uuid.parse(agreementId), text.parse(reason)), M);
}
export async function refundDepositAction(agreementId: string, data: unknown) {
  return runAction("incubation.money", (me) => refundDeposit(db, me, uuid.parse(agreementId), z.object({ on: text, keep: text, keepReason: text, mode: text, reference: text }).parse(data)), M);
}
export async function askExtensionAction(agreementId: string, months: number | null, reason: string) {
  return runAction("incubation.manage", (me) => askExtension(db, me, uuid.parse(agreementId), z.number({ message: "Please write the longer stay in whole months, from 1 to 60." }).parse(months), text.parse(reason)), M);
}
export async function takeBackExtensionAction(id: string, reason: string) {
  return runAction("incubation.manage", (me) => takeBackExtension(db, me, uuid.parse(id), text.parse(reason)), M);
}
export async function makeIncubateeDraftsAction(data: unknown) {
  return runAction("incubation.manage", async (me) => {
    if ((await switchedOffModules()).includes("invoicing")) throw new UserFacingError("Invoicing is switched off, so no draft bill can be made.");
    return makeIncubateeDrafts(db, me, z.object({ month: z.string().regex(/^\d{4}-\d{2}-01$/, "Please choose a month.") }).parse(data).month);
  }, M);
}
export async function addServiceRequestAction(data: unknown) {
  return runAction("incubation.manage", async (me) => ({ id: await addRequest(db, me, z.object({ tenantId: uuid, categoryId: z.number({ message: "Please choose what they need from the list." }).int(), details: text }).parse(data)) }), M);
}
export async function moveServiceRequestAction(id: string, to: string, note: string) {
  return runAction("incubation.manage", (me) => moveRequest(db, me, uuid.parse(id), z.enum(["IN_PROGRESS", "DONE", "CANCELLED"]).parse(to), text.parse(note)), M);
}
export async function resendServiceRequestAction(id: string, categoryId: number) {
  return runAction("incubation.manage", (me) => resendRequest(db, me, uuid.parse(id), z.number({ message: "Please choose what they need from the list." }).int().parse(categoryId)), M);
}
export async function saveIncubationSettingsAction(data: unknown) {
  return runAction("incubation.settings", (me) => saveIncSettings(db, me, z.object({ entityName: text, billedHere: z.boolean(), billDeptCode: text, stages: text }).parse(data)), M);
}
export async function saveServiceCategoryAction(id: number | null, data: unknown) {
  return runAction("incubation.settings", (me) => saveCategory(db, me, id === null ? null : z.number().int().parse(id), z.object({ name: text, deptCode: text, isActive: z.boolean() }).parse(data)), M);
}
