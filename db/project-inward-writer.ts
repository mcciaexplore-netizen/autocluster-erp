/**
 * Material in and the inward register (Module 5, steps 16 and 17): what a customer sent, how much, whether it comes back, who received it
 * and when. Each entry has an inward number (ACDRI/ENV/1220/36 style) from the pattern and counting choices in Settings > Projects; until those
 * are chosen nothing is saved. A number is never reused, even when an entry is cancelled. Kept free of Next.js imports.
 */
import { and, asc, eq } from "drizzle-orm";
import { lineProblem } from "@/lib/projects/challan";
import { cleanReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { checkLabFiles } from "./lab-common";
import { returnedInward } from "./inward-return-read";
import { completeStepsByKey, doerOf, recordEvent } from "./project-writer";
import { takeProjectNumber } from "./project-numbers";
import { UserFacingError } from "./quote-writer";
import { appUsers, inwardEntries, inwardItems, projects } from "./schema";

export interface InwardItemInput {
  description: string;
  quantity: number;
  unit: string;
  returnable: boolean;
  note?: string;
}

export interface InwardInput {
  projectId: string;
  receivedOn: string;
  /** app_users.id of who received it; empty = the person recording it. */
  receivedBy: string | null;
  note: string;
  items: InwardItemInput[];
  /** Photos or papers that came with it (files.id). */
  fileIds?: string[];
}

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
export const INWARD_ENTITY = "inward_entry";

/** The uploaded files of an entry, each once. */
export async function inwardFiles(tx: Tx, ids: string[] | undefined): Promise<string[]> {
  const want = [...new Set(ids ?? [])];
  if (want.length > 20) throw new UserFacingError("Please keep it to 20 files in one entry.");
  await checkLabFiles(tx, want, "One of the files could not be found. Please upload it again.");
  return want;
}

/** The checks on what was received, for a project and for an enquiry. */
export function checkInward(input: Pick<InwardInput, "receivedOn" | "items">, today: string) {
  if (!isoDay.test(input.receivedOn)) throw new UserFacingError("Please choose the date the material was received.");
  if (input.receivedOn > today) throw new UserFacingError("The date received can't be in the future.");
  if (!input.items.length) throw new UserFacingError("Please add at least one item.");
  if (input.items.length > 100) throw new UserFacingError("Please keep it to 100 items in one entry.");
  for (const [i, it] of input.items.entries()) {
    const p = lineProblem(it);
    if (p) throw new UserFacingError(`Item ${i + 1}: ${p}`);
    if (it.unit.length > 20) throw new UserFacingError(`Item ${i + 1}: please keep the unit under 20 characters.`);
    if ((it.note ?? "").length > 300) throw new UserFacingError(`Item ${i + 1}: please keep the note under 300 characters.`);
  }
}

export async function recordInward(db: DB, input: InwardInput, userId: string, today: string = todayInIndia()) {
  checkInward(input, today);
  const note = input.note.replace(/\s+/g, " ").trim().slice(0, 1000);
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, input.projectId)).for("update");
    if (!p) throw new UserFacingError("This project could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled.");
    const by = await doerOf(tx, userId);
    let receiver = by;
    if (input.receivedBy && input.receivedBy !== userId) {
      const [u] = await tx.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, input.receivedBy));
      if (!u) throw new UserFacingError("The person who received it could not be found.");
      receiver = { id: u.id, name: u.n };
    }
    const number = await takeProjectNumber(tx, "INWARD", p.deptCode, input.receivedOn);
    const [e] = await tx
      .insert(inwardEntries)
      .values({ projectId: p.id, number, receivedOn: input.receivedOn, receivedBy: receiver.id, receivedByName: receiver.name, note: note || null, fileIds: await inwardFiles(tx, input.fileIds), createdBy: userId })
      .returning();
    await tx.insert(inwardItems).values(
      input.items.map((it, i) => ({ entryId: e.id, description: it.description.replace(/\s+/g, " ").trim(), quantity: String(it.quantity), unit: it.unit.trim() || null, returnable: it.returnable, note: it.note?.trim() || null, sortOrder: i })),
    );
    const returnable = input.items.filter((i) => i.returnable).length;
    await recordEvent(tx, p.id, {
      kind: "INWARD",
      summary: `Material received: inward number ${number}, ${input.items.length} ${input.items.length === 1 ? "item" : "items"}${returnable ? ` (${returnable} to be returned)` : ""}, received by ${receiver.name} on ${input.receivedOn}.`,
      by,
      data: { inwardId: e.id, number },
    });
    await completeStepsByKey(tx, p.id, ["material_in", "inward_register"], by, `Inward number ${number}.`);
    return { id: e.id, number };
  });
}

/** Cancels an entry made by mistake. Needs a reason; the number stays used and is never given again. */
export async function cancelInward(db: DB, entryId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [e] = await tx.select().from(inwardEntries).where(eq(inwardEntries.id, entryId)).for("update");
    if (!e) throw new UserFacingError("This entry could not be found.");
    if (e.cancelledAt) throw new UserFacingError("This entry is already cancelled.");
    const items = await tx.select({ id: inwardItems.id }).from(inwardItems).where(eq(inwardItems.entryId, entryId)).orderBy(asc(inwardItems.id));
    const back = [...(await returnedInward(tx, items.map((i) => i.id))).values()].flatMap((r) => r.deliveries.map((d) => d.number));
    if (back.length) throw new UserFacingError(`Material of this entry has already gone back to the customer (delivery challan ${[...new Set(back)].join(", ")}), so the entry can't be cancelled.`);
    await tx.update(inwardEntries).set({ cancelledAt: new Date(), cancelReason: why.reason }).where(and(eq(inwardEntries.id, entryId)));
    const by = await doerOf(tx, userId);
    await recordEvent(tx, e.projectId, { kind: "INWARD", summary: `Inward entry ${e.number} was cancelled. Its number will not be used again.`, reason: why.reason, by, entity: { type: INWARD_ENTITY, id: entryId }, data: { inwardId: entryId } });
    return { number: e.number };
  });
}
