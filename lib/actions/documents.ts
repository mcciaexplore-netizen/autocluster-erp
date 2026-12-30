"use server";

/** Documents and NABL (Module 11). Opening the module is the permission checked here; who may do what to a document is decided in the writers, by name. */
import { z } from "zod";
import { db } from "@/db";
import { addFinding, closeFinding, finishAudit, saveAudit, saveCorrectiveAction } from "@/db/documents-audit-writer";
import { addScopeTests, removeCertificate, removeScopeTest, saveCertificate } from "@/db/documents-nabl";
import { saveDocSettings, saveDocType } from "@/db/documents-settings-writer";
import { createDocument, saveDraft, setWithdrawn, stepVersion, updateDocument } from "@/db/documents-writer";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { refuseUnprintable } from "@/lib/documents-file";

const M = { module: "documents" } as const;
const realDay = day.refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, { message: "This date does not exist. Please check it." });
const noDay = z.union([z.literal("").transform(() => null), realDay, z.null()]);
const text = z.string().max(5000);
const dept = z.string().max(20).nullable();

const documentInput = z.object({ number: text, title: text, typeId: z.number().int({ message: "Please choose the document type." }), deptCode: dept, ownerId: z.string().uuid({ message: "Please choose the owner of the document." }), reviewOn: noDay });

export async function createDocumentAction(data: unknown) {
  return runAction("documents.view", async (me) => ({ id: await createDocument(db, me, documentInput.parse(data)) }), M);
}
export async function updateDocumentAction(id: string, data: unknown) {
  return runAction("documents.view", (me) => updateDocument(db, me, uuid.parse(id), documentInput.parse(data)), M);
}
export async function setDocumentWithdrawnAction(id: string, withdrawn: boolean, reason: string) {
  return runAction("documents.view", (me) => setWithdrawn(db, me, uuid.parse(id), z.boolean().parse(withdrawn), text.parse(reason)), M);
}
export async function saveDocumentDraftAction(id: string, data: unknown) {
  return runAction("documents.view", async (me) => {
    const v = z.object({ version: text, fileId: z.string().uuid({ message: "Please add the PDF of this version." }), sourceFileId: uuid.nullable(), changeNote: text }).parse(data);
    await refuseUnprintable(v.fileId);
    await saveDraft(db, me, uuid.parse(id), v);
  }, M);
}
export async function stepDocumentVersionAction(versionId: string, step: string, data: unknown) {
  return runAction("documents.view", async (me) => {
    const s = z.enum(["SEND", "CHECK", "APPROVE", "RETURN", "TAKE_BACK"]).parse(step);
    await stepVersion(db, me, uuid.parse(versionId), s, z.object({ note: text.optional(), reviewOn: noDay.optional() }).parse(data ?? {}));
  }, M);
}

export async function saveNablCertificateAction(id: string | null, data: unknown) {
  return runAction("documents.view", async (me) => {
    await saveCertificate(db, me, id === null ? null : uuid.parse(id), z.object({ deptCode: z.string().min(1, { message: "Please choose the lab." }).max(20), certificateNo: text, validFrom: noDay, validUntil: realDay }).parse(data));
  }, M);
}
export async function removeNablCertificateAction(id: string) {
  return runAction("documents.view", (me) => removeCertificate(db, me, uuid.parse(id)), M);
}
export async function addNablTestsAction(certificateId: string, lines: unknown) {
  return runAction("documents.view", async (me) => ({ added: await addScopeTests(db, me, uuid.parse(certificateId), z.array(z.object({ testName: text, standard: text })).max(500, { message: "Please add up to 500 tests at a time." }).parse(lines)) }), M);
}
export async function removeNablTestAction(id: string) {
  return runAction("documents.view", (me) => removeScopeTest(db, me, uuid.parse(id)), M);
}

export async function saveAuditAction(id: string | null, data: unknown) {
  return runAction("documents.view", async (me) => {
    await saveAudit(db, me, id === null ? null : uuid.parse(id), z.object({ title: text, deptCode: dept, plannedOn: realDay, auditor: text, scope: text }).parse(data));
  }, M);
}
export async function finishAuditAction(id: string, data: unknown) {
  return runAction("documents.view", (me) => finishAudit(db, me, uuid.parse(id), z.object({ status: z.enum(["DONE", "CANCELLED"]), doneOn: noDay, summary: text }).parse(data)), M);
}
export async function addFindingAction(data: unknown) {
  return runAction("documents.view", async (me) => {
    await addFinding(db, me, z.object({ auditId: uuid.nullable(), kind: z.enum(["NC", "OBSERVATION"]), deptCode: dept, foundOn: realDay, description: text, responsibleId: uuid.nullable(), dueOn: noDay }).parse(data));
  }, M);
}
export async function saveCorrectiveActionAction(id: string, value: string) {
  return runAction("documents.view", (me) => saveCorrectiveAction(db, me, uuid.parse(id), text.parse(value)), M);
}
export async function closeFindingAction(id: string, open: boolean, note: string) {
  return runAction("documents.view", (me) => closeFinding(db, me, uuid.parse(id), z.boolean().parse(open), text.parse(note)), M);
}

export async function saveDocumentSettingsAction(data: unknown) {
  return runAction("documents.settings", async (me) => {
    await saveDocSettings(db, me.id, z.object({ qualityManagerId: uuid.nullable(), stampText: text, nablReminderDays: z.string().max(100), reviewLeadDays: z.number(), notCoveredText: text, nablMarkFileId: uuid.nullable() }).parse(data));
  }, M);
}
export async function saveDocumentTypeAction(data: unknown) {
  return runAction("documents.settings", async (me) => {
    await saveDocType(db, me.id, z.object({ id: z.number().int().nullable(), name: text, isActive: z.boolean() }).parse(data));
  }, M);
}
