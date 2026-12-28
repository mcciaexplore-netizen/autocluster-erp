"use server";

/**
 * Admin's spaces, tenants and agreements (Module 10, part 1, stage A1). Every action needs admin.manage in the Admin department (and the module
 * switched on). A revised rent is not here: it goes through the approval table (stage A2).
 */
import { z } from "zod";
import { db } from "@/db";
import { addAgreement, addTenantNote, endAgreement, saveSpace, saveTenant, setTenantStatus, updateAgreement } from "@/db/admin-tenant-writer";
import { uuid } from "@/lib/actions/run-action";
import { runAdmin } from "@/lib/admin/run";

const text = (max: number) => z.string().max(max);

const spaceInput = z.object({ id: uuid.optional(), name: text(1000), areaSqFt: text(40), location: text(2000), notes: text(20000), isActive: z.boolean() });

export async function saveSpaceAction(data: unknown) {
  return runAdmin(async (me) => saveSpace(db, me.id, spaceInput.parse(data)));
}

const tenantInput = z.object({ id: uuid.optional(), name: text(1000), contactName: text(2000), phone: text(1000), email: text(1000), pan: text(400), gstin: text(400), address: text(20000) });

export async function saveTenantAction(data: unknown) {
  return runAdmin(async (me) => saveTenant(db, me.id, tenantInput.parse(data)));
}

export async function setTenantStatusAction(tenantId: string, status: string, reason: string) {
  return runAdmin(async (me) => {
    await setTenantStatus(db, me.id, uuid.parse(tenantId), z.enum(["ACTIVE", "ENDED"]).parse(status), text(5000).parse(reason));
    return {};
  });
}

export async function addTenantNoteAction(tenantId: string, note: string) {
  return runAdmin(async (me) => addTenantNote(db, me.id, uuid.parse(tenantId), text(20000).parse(note)));
}

const agreementInput = z.object({
  tenantId: uuid,
  spaceId: uuid,
  agreementNo: text(1000),
  startsOn: text(10),
  endsOn: text(10),
  areaSqFt: text(40),
  monthlyRent: text(40),
  fileId: uuid.nullable(),
  notes: text(20000),
});

export async function addAgreementAction(data: unknown) {
  return runAdmin(async (me) => addAgreement(db, me.id, agreementInput.parse(data)));
}

const agreementChange = z.object({ id: uuid, agreementNo: text(1000), areaSqFt: text(40), fileId: uuid.nullable(), notes: text(20000) });

export async function updateAgreementAction(data: unknown) {
  return runAdmin(async (me) => updateAgreement(db, me.id, agreementChange.parse(data)));
}

export async function endAgreementAction(agreementId: string, endedOn: string, reason: string) {
  return runAdmin(async (me) => {
    await endAgreement(db, me.id, uuid.parse(agreementId), text(10).parse(endedOn), text(5000).parse(reason));
    return {};
  });
}
