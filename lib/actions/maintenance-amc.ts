"use server";

/**
 * AMC contracts (Module 9): add or change a contract, cancel it with a reason, record a vendor's visit. Part of the AMC pages, so every
 * action needs maintenance.amc (and the module switched on). No payment is handled here: purchasing belongs to a later module.
 */
import { z } from "zod";
import { db } from "@/db";
import { addAmcVisit, cancelAmc, saveAmc } from "@/db/maintenance-amc-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { AMC_FREQUENCIES } from "@/lib/maintenance/states";

const OPTS = { module: "maintenance" } as const;
const PERM = "maintenance.amc" as const;

const amcInput = z.object({
  id: uuid.optional(),
  contractNo: z.string().max(1000),
  vendorId: uuid,
  startsOn: z.string().max(10),
  endsOn: z.string().max(10),
  frequency: z.enum(AMC_FREQUENCIES),
  location: z.string().max(10000),
  amount: z.string().max(40),
  fileId: uuid.nullable(),
  notes: z.string().max(10000),
  equipmentIds: z.array(uuid).max(200),
});

/** Add a contract, or change one (its machines too). */
export async function saveAmcAction(data: unknown) {
  return runAction(PERM, async (me) => saveAmc(db, me.id, amcInput.parse(data)), OPTS);
}

export async function cancelAmcAction(amcId: string, why: string) {
  return runAction(
    PERM,
    async (me) => {
      await cancelAmc(db, me.id, uuid.parse(amcId), z.string().max(2000).parse(why));
      return {};
    },
    OPTS,
  );
}

const visitInput = z.object({ visitedOn: z.string().max(10), done: z.string().max(10000), reportFileId: uuid.nullable() });

/** Record a visit the vendor made: the date, what was done, and the visit report. */
export async function addAmcVisitAction(amcId: string, data: unknown) {
  return runAction(
    PERM,
    async (me) => {
      await addAmcVisit(db, me.id, uuid.parse(amcId), visitInput.parse(data));
      return {};
    },
    OPTS,
  );
}
