"use server";

/**
 * Material in and the inward register, returnable challans, and delivery (Module 5). Material Planning (level 7) and Store (level 8) record
 * them; numbers come from the patterns in Settings > Projects and nothing is numbered until they are set.
 */
import { z } from "zod";
import { db } from "@/db";
import { cancelChallan, createChallanIn, createChallanOut } from "@/db/project-challan-writer";
import { recordDelivery } from "@/db/project-delivery-writer";
import { cancelInward, recordInward } from "@/db/project-inward-writer";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { parseChallanIn, parseChallanOut, parseInward } from "@/lib/projects/material-schemas";

export async function recordInwardAction(input: unknown) {
  return runAction("projects.material", async (me) => recordInward(db, parseInward(input), me.id));
}

export async function cancelInwardAction(entryId: string, reason: string) {
  return runAction("projects.material", async (me) => cancelInward(db, uuid.parse(entryId), me.id, reason));
}

export async function createChallanOutAction(input: unknown) {
  return runAction("projects.material", async (me) => createChallanOut(db, parseChallanOut(input), me.id));
}

export async function createChallanInAction(input: unknown) {
  return runAction("projects.material", async (me) => createChallanIn(db, parseChallanIn(input), me.id));
}

export async function cancelChallanAction(challanId: string, reason: string) {
  return runAction("projects.material", async (me) => cancelChallan(db, uuid.parse(challanId), me.id, reason));
}

const deliveryInput = z.object({ projectId: uuid, deliveredOn: day, sentBy: uuid.nullable(), itemsNote: z.string().max(1000), note: z.string().max(1000) });

export async function recordDeliveryAction(input: unknown) {
  return runAction("projects.material", async (me) => recordDelivery(db, deliveryInput.parse(input), me.id));
}
