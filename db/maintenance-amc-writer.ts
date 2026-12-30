/**
 * AMC contracts (Module 9): a contract with a vendor for one or more machines, its visits, and cancelling it with a reason. No payment
 * handling: purchasing belongs to Module 8. Kept free of Next.js imports.
 */
import { and, eq, inArray } from "drizzle-orm";
import { isIsoDate } from "../lib/maintenance/calibration";
import { LIMIT, cleanText } from "../lib/maintenance/limits";
import { AMC_FREQUENCIES, type AmcFrequency } from "../lib/maintenance/states";
import { todayInIndia } from "../lib/tickets";
import type { DB } from "./client";
import { checkMntFiles, mntLog, nameOf, needReason, told, uuidLike } from "./maintenance-common";
import { UserFacingError } from "./quote-writer";
import { mntAmcMachines, mntAmcs, mntAmcVisits, mntEquipment, vendors } from "./schema";
import { withoutGrouping } from "@/lib/quotes/strict-number";

export interface AmcInput {
  id?: string;
  contractNo: string;
  vendorId: string;
  startsOn: string;
  endsOn: string;
  frequency: AmcFrequency;
  location: string;
  /** Rupees as typed ("1,20,000.50"), or empty when it is not known. */
  amount: string;
  fileId: string | null;
  notes: string;
  equipmentIds: string[];
}

/** "1,20,000.50" or "₹ 1200" as a plain amount with two decimals, or null when empty. */
export function cleanAmount(v: string): string | null {
  const t = withoutGrouping(v);
  if (t === "") return null;
  if (t == null || !/^\d{1,10}(\.\d{1,2})?$/.test(t)) throw new UserFacingError("Please write the amount as a number, for example 120000 or 120000.50.");
  return Number(t).toFixed(2);
}

export async function saveAmc(db: DB, userId: string, input: AmcInput): Promise<{ id: string }> {
  if (!uuidLike(input.vendorId)) throw new UserFacingError("Please choose the vendor.");
  if (!isIsoDate(input.startsOn) || !isIsoDate(input.endsOn)) throw new UserFacingError("Please choose the start and end dates of the contract.");
  if (input.endsOn < input.startsOn) throw new UserFacingError("The contract cannot end before it starts.");
  if (!AMC_FREQUENCIES.includes(input.frequency)) throw new UserFacingError("Please choose how often the vendor visits.");
  const machineIds = [...new Set((input.equipmentIds ?? []).filter(uuidLike))];
  if (!machineIds.length) throw new UserFacingError("Please choose at least one machine the contract covers.");
  if (machineIds.length > 200) throw new UserFacingError("A contract may cover at most 200 machines.");
  const amount = cleanAmount(input.amount);
  const v = {
    contractNo: told(() => cleanText(input.contractNo, LIMIT.id, "the contract number")),
    location: told(() => cleanText(input.location, LIMIT.short, "the location")),
    notes: told(() => cleanText(input.notes, LIMIT.text, "the notes")),
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    frequency: input.frequency,
    amount,
    fileId: input.fileId || null,
  };
  return db.transaction(async (tx) => {
    const [vendor] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, input.vendorId));
    if (!vendor) throw new UserFacingError("That vendor could not be found. Please choose it again.");
    const machines = await tx.select({ id: mntEquipment.id, status: mntEquipment.status, code: mntEquipment.equipmentId }).from(mntEquipment).where(inArray(mntEquipment.id, machineIds));
    if (machines.length !== machineIds.length) throw new UserFacingError("One of the machines could not be found. Please choose the machines again.");
    if (v.fileId) {
      if (!uuidLike(v.fileId)) throw new UserFacingError("That file could not be found. Please upload the contract again.");
      await checkMntFiles(tx, [v.fileId], "That contract file could not be found. Please upload it again.");
    }
    let id = input.id ?? "";
    let before: string[] = [];
    if (id) {
      const [cur] = await tx.select().from(mntAmcs).where(eq(mntAmcs.id, id)).for("update");
      if (!cur) throw new UserFacingError("This contract could not be found.");
      if (cur.status === "CANCELLED") throw new UserFacingError("A cancelled contract cannot be changed.");
      before = (await tx.select({ id: mntAmcMachines.equipmentId }).from(mntAmcMachines).where(eq(mntAmcMachines.amcId, id))).map((r) => r.id);
      const added = machines.filter((m) => !before.includes(m.id) && m.status === "RETIRED");
      if (added.length) throw new UserFacingError(`Machine ${added[0].code} is retired and cannot be added to a contract.`);
      await tx.update(mntAmcs).set({ ...v, vendorId: vendor.id, updatedAt: new Date() }).where(eq(mntAmcs.id, id));
    } else {
      const retired = machines.find((m) => m.status === "RETIRED");
      if (retired) throw new UserFacingError(`Machine ${retired.code} is retired and cannot be added to a contract.`);
      const [row] = await tx.insert(mntAmcs).values({ ...v, vendorId: vendor.id, createdBy: userId }).returning({ id: mntAmcs.id });
      id = row.id;
    }
    const drop = before.filter((x) => !machineIds.includes(x));
    if (drop.length) await tx.delete(mntAmcMachines).where(and(eq(mntAmcMachines.amcId, id), inArray(mntAmcMachines.equipmentId, drop)));
    const add = machineIds.filter((x) => !before.includes(x));
    if (add.length) await tx.insert(mntAmcMachines).values(add.map((equipmentId) => ({ amcId: id, equipmentId })));
    await mntLog(tx, { kind: "amc", id }, input.id ? "changed" : "added", `${input.id ? "Changed" : "Added"} the AMC with ${vendor.name} (${v.startsOn} to ${v.endsOn}), ${machineIds.length} machine${machineIds.length === 1 ? "" : "s"}${drop.length || add.length ? `; ${add.length} added, ${drop.length} taken off` : ""}.`, userId);
    return { id };
  });
}

export async function cancelAmc(db: DB, userId: string, id: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(mntAmcs).where(eq(mntAmcs.id, id)).for("update");
    if (!cur) throw new UserFacingError("This contract could not be found.");
    if (cur.status === "CANCELLED") throw new UserFacingError("This contract is already cancelled.");
    await tx.update(mntAmcs).set({ status: "CANCELLED", cancelReason: why, updatedAt: new Date() }).where(eq(mntAmcs.id, id));
    await mntLog(tx, { kind: "amc", id }, "cancelled", `Cancelled the AMC (${cur.startsOn} to ${cur.endsOn}).`, userId, why);
  });
}

/** Records a visit the vendor made, with what was done and the visit report. */
export async function addAmcVisit(db: DB, userId: string, amcId: string, input: { visitedOn: string; done: string; reportFileId: string | null }, today: string = todayInIndia()) {
  if (!isIsoDate(input.visitedOn)) throw new UserFacingError("Please choose the date of the visit.");
  const done = told(() => cleanText(input.done, LIMIT.text, "what was done"));
  if (done.length < 5) throw new UserFacingError("Please write what was done at the visit (at least 5 letters).");
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(mntAmcs).where(eq(mntAmcs.id, amcId)).for("update");
    if (!a) throw new UserFacingError("This contract could not be found.");
    if (a.status === "CANCELLED") throw new UserFacingError("A cancelled contract cannot have new visits.");
    if (input.visitedOn > today) throw new UserFacingError("A visit cannot be in the future.");
    if (input.visitedOn < a.startsOn || input.visitedOn > a.endsOn) throw new UserFacingError("The visit date is outside the contract period.");
    if (input.reportFileId) {
      if (!uuidLike(input.reportFileId)) throw new UserFacingError("That file could not be found. Please upload the report again.");
      await checkMntFiles(tx, [input.reportFileId], "That report file could not be found. Please upload it again.");
    }
    const [row] = await tx.insert(mntAmcVisits).values({ amcId, visitedOn: input.visitedOn, done, reportFileId: input.reportFileId || null, createdBy: userId, createdByName: await nameOf(tx, userId) }).returning({ id: mntAmcVisits.id });
    await mntLog(tx, { kind: "amc", id: amcId }, "visit", `A visit on ${input.visitedOn} was recorded: ${done.slice(0, 200)}`, userId);
    return row;
  });
}
