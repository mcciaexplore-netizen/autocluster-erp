"use server";

/**
 * Admin's register of housekeeping and security bills (Module 10, part 1, stage A5). Adding and revising a bill need admin.manage in the Admin department;
 * the list of services needs admin.settings. Every action also needs the module switched on. Nothing here deletes anything or pays anything.
 */
import { z } from "zod";
import { db } from "@/db";
import { addVendorBill, reviseVendorBill, saveBillService } from "@/db/admin-vendor-bill-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { runAdmin } from "@/lib/admin/run";

const text = (max: number) => z.string().max(max);

const billInput = z.object({ vendorId: uuid, serviceId: uuid, month: text(10), billNo: text(200), billDate: text(10), amount: text(40), narration: text(20000), fileId: uuid.nullable(), adviceNo: text(200) });

export async function addVendorBillAction(data: unknown) {
  return runAdmin(async (me) => addVendorBill(db, me.id, billInput.parse(data)), "admin.manage", "add or revise housekeeping and security bills");
}

export async function reviseVendorBillAction(id: string, data: unknown, reason: string) {
  return runAdmin(async (me) => reviseVendorBill(db, me.id, uuid.parse(id), billInput.parse(data), text(5000).parse(reason)), "admin.manage", "add or revise housekeeping and security bills");
}

export async function saveBillServiceAction(data: unknown) {
  return runAction(
    "admin.settings",
    async (me) => saveBillService(db, me.id, z.object({ id: uuid.optional(), name: text(1000), isActive: z.boolean() }).parse(data)),
    { module: "admin" },
  );
}
