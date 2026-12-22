"use server";

/**
 * Purchase, fixed-rate contracts and margins (Module 8, Pratik's answer 2). A contract is asked for through the approval table (row 17);
 * the margin of each department is a Settings > Purchase value.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { addContract, endContract, saveMargins } from "@/db/purchase-contract-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import type { ContractInput } from "@/lib/purchase/contracts";

const contractInput = z.object({
  vendorId: z.string().max(60),
  deptCode: z.string().max(20),
  title: z.string().max(1000),
  scope: z.string().max(4000),
  rate: z.string().max(40),
  unit: z.string().max(100),
  validFrom: z.string().max(20),
  validTo: z.string().max(20),
  fileId: uuid.nullable(),
});
const margin = z.object({ deptCode: z.string().max(20), margin: z.string().max(20) });
const why = z.string().max(2000);

/** Writes a fixed-rate contract with a vendor and sends it for approval (row 17). */
export async function addPurchaseContractAction(input: z.input<typeof contractInput>, reason: string) {
  return runAction("purchase.vendors", async (me) => addContract(db, contractInput.parse(input) as Partial<ContractInput>, me.id, why.parse(reason)), { module: "purchase" });
}

/** Ends an active contract early, with a reason. */
export async function endPurchaseContractAction(id: string, reason: string) {
  return runAction("purchase.vendors", async (me) => endContract(db, uuid.parse(id), why.parse(reason), me.id), { module: "purchase" });
}

/** Saves the margin of each department listed (an empty box clears it). */
export async function saveMarginsAction(input: z.input<typeof margin>[]) {
  return runAction("purchase.settings", async (me) => saveMargins(db, z.array(margin).max(200).parse(input), me.id), { module: "purchase" });
}
