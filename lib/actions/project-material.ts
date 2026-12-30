"use server";

/**
 * Material in and the inward register, returnable challans, and delivery (Module 5). Material Planning (level 7) and Store (level 8) record
 * them; numbers come from the patterns in Settings > Projects and nothing is numbered until they are set.
 */
import { z } from "zod";
import { db } from "@/db";
import { cancelChallan, createChallanIn, createChallanOut } from "@/db/project-challan-writer";
import { recordDelivery, undoReturns } from "@/db/project-delivery-writer";
import { addVendorReports, removeVendorReport } from "@/db/vendor-report-writer";
import { cancelLeadInward, recordLeadInward, returnLeadInward } from "@/db/lead-inward-writer";
import { cancelInward, recordInward } from "@/db/project-inward-writer";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { parseChallanIn, parseChallanOut, parseDelivery, parseInward, parseLeadInward } from "@/lib/projects/material-schemas";

export async function recordInwardAction(input: unknown) {
  return runAction("projects.material", async (me) => recordInward(db, parseInward(input), me.id));
}

export async function cancelInwardAction(entryId: string, reason: string) {
  return runAction("projects.material", async (me) => cancelInward(db, uuid.parse(entryId), me.id, reason));
}

/** Material for a feasibility check, before there is a project. */
export async function recordLeadInwardAction(input: unknown) {
  return runAction("projects.material", async (me) => recordLeadInward(db, parseLeadInward(input), me.id), { module: "projects" });
}

export async function returnLeadInwardAction(id: string, returnedOn: string) {
  return runAction("projects.material", async (me) => returnLeadInward(db, uuid.parse(id), day.parse(returnedOn), me.id), { module: "projects" });
}

export async function cancelLeadInwardAction(id: string, reason: string) {
  return runAction("projects.material", async () => cancelLeadInward(db, uuid.parse(id), z.string().max(2000).parse(reason)), { module: "projects" });
}

export async function createChallanOutAction(input: unknown) {
  return runAction("projects.material", async (me) => createChallanOut(db, parseChallanOut(input), me.id));
}

export async function createChallanInAction(input: unknown) {
  return runAction("projects.material", async (me) => createChallanIn(db, parseChallanIn(input), me.id));
}

/** The vendor's report of an outsourced project: with a goods receipt it is Store's or Purchase's to add, on the project it is Store's. */
export async function addVendorReportsAction(projectId: string, fileIds: string[]) {
  return runAction("projects.material", async (me) => addVendorReports(db, { projectId: uuid.parse(projectId), fileIds: z.array(uuid).max(20).parse(fileIds) }, me.id), { module: "projects" });
}

export async function removeVendorReportAction(id: string, reason: string) {
  return runAction("projects.material", async (me) => removeVendorReport(db, uuid.parse(id), me.id, z.string().max(2000).parse(reason)), { module: "projects" });
}

export async function cancelChallanAction(challanId: string, reason: string) {
  return runAction("projects.material", async (me) => cancelChallan(db, uuid.parse(challanId), me.id, reason));
}

export async function recordDeliveryAction(input: unknown) {
  return runAction("projects.material", async (me) => recordDelivery(db, parseDelivery(input), me.id));
}

export async function undoReturnsAction(deliveryId: string, reason: string) {
  return runAction("projects.material", async (me) => undoReturns(db, uuid.parse(deliveryId), me.id, z.string().max(2000).parse(reason)));
}
