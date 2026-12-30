"use server";

/**
 * Purchase, Goods receipt (Module 8): record goods received against an approved order (purchase.grn) or an emergency receipt without an
 * order (purchase.emergency), accept a receipt into stock, send an emergency receipt for approval (row 11), cancel a draft, and ask to
 * reverse an accepted receipt (row 10). Who may do which depends on the kind of receipt, so each action checks that too.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { acceptGrn, askEmergencyGrn, askReversal, cancelGrn, createGrn, grnInfo, saveGrn } from "@/db/purchase-grn-writer";
import { UserFacingError } from "@/db/quote-writer";
import { addVendorReports, projectOfGrn } from "@/db/vendor-report-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { runAction, uuid } from "@/lib/actions/run-action";
import type { GrnInput } from "@/lib/purchase/grn";

const line = z.object({
  orderLineId: uuid.nullable().optional(),
  itemId: uuid.nullable().optional(),
  description: z.string().max(1000),
  unit: z.string().max(100),
  receivedQty: z.string().max(30),
  acceptedQty: z.string().max(30),
  rejectedQty: z.string().max(30),
  rate: z.string().max(30),
  batchNo: z.string().max(200),
  expiryDate: z.string().max(20),
});
const grnInput = z.object({
  orderId: uuid.nullable().optional(),
  vendorId: z.string().max(60),
  deptCode: z.string().max(40),
  receivedOn: z.string().max(20),
  challanNo: z.string().max(200),
  challanDate: z.string().max(20),
  billNo: z.string().max(200),
  billDate: z.string().max(20),
  challanFileId: z.string().max(60),
  inspectionResult: z.string().max(30),
  inspectionRemark: z.string().max(8000),
  inspectionFileId: z.string().max(60),
  note: z.string().max(8000),
  lines: z.array(line).max(300),
});
const why = z.string().max(2000);

/** The vendor's report that came with the goods: kept on the outsourced project the order was made for. */
export async function addGrnReportAction(grnId: string, fileIds: string[]) {
  return runAction("purchase.grn", async (me) => {
    const id = await existing(me, uuid.parse(grnId));
    const project = await projectOfGrn(db, id);
    if (!project) throw new UserFacingError("This receipt does not belong to an outsourced project.");
    return addVendorReports(db, { projectId: project.id, fileIds: z.array(uuid).max(20).parse(fileIds), grnId: id }, me.id);
  }, { module: "purchase" });
}


const BOTH = ["purchase.grn", "purchase.emergency"] as const;

/** A receipt against an order needs purchase.grn; an emergency receipt needs purchase.emergency. */
function kindRefusal(me: CurrentUser, emergency: boolean): string | null {
  if (emergency) return can(me, "purchase.emergency") ? null : "You don't have permission to record an emergency goods receipt. Ask your admin if you need it.";
  return can(me, "purchase.grn") ? null : "You don't have permission to record goods received against an order. Ask your admin if you need it.";
}

async function existing(me: CurrentUser, id: string): Promise<string> {
  const g = await grnInfo(db, id);
  if (!g) throw new UserFacingError("This goods receipt could not be found.");
  const refusal = kindRefusal(me, g.emergency);
  if (refusal) throw new UserFacingError(refusal);
  return id;
}

/** Starts a receipt (a draft): against an approved order, or an emergency receipt when no order is given. */
export async function createGrnAction(input: z.input<typeof grnInput>) {
  return runAction(
    [...BOTH],
    async (me) => {
      const parsed = grnInput.parse(input);
      const refusal = kindRefusal(me, !parsed.orderId);
      if (refusal) throw new UserFacingError(refusal);
      return createGrn(db, parsed as Partial<GrnInput>, me.id);
    },
    { module: "purchase" },
  );
}

/** Changes a draft receipt. */
export async function saveGrnAction(id: string, input: z.input<typeof grnInput>) {
  return runAction([...BOTH], async (me) => saveGrn(db, await existing(me, uuid.parse(id)), grnInput.parse(input) as Partial<GrnInput>, me.id), { module: "purchase" });
}

/** Accepts a receipt against an order: the goods go into stock. */
export async function acceptGrnAction(id: string) {
  return runAction("purchase.grn", async (me) => acceptGrn(db, uuid.parse(id), me.id), { module: "purchase" });
}

/** Sends an emergency receipt for approval (row 11). */
export async function askEmergencyGrnAction(id: string, reason: string) {
  return runAction("purchase.emergency", async (me) => askEmergencyGrn(db, uuid.parse(id), me.id, why.parse(reason)), { module: "purchase" });
}

/** Cancels a draft receipt that is not needed. */
export async function cancelGrnAction(id: string, reason: string) {
  return runAction([...BOTH], async (me) => cancelGrn(db, await existing(me, uuid.parse(id)), why.parse(reason), me.id), { module: "purchase" });
}

/** Asks to reverse an accepted receipt (row 10, stock adjustment: Store asks). */
export async function askGrnReversalAction(id: string, reason: string) {
  return runAction("purchase.grn", async (me) => askReversal(db, uuid.parse(id), why.parse(reason), me.id), { module: "purchase" });
}
