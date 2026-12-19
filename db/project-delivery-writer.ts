/**
 * Material out / delivery (Module 5, step 26): the delivery challan, its date and who sent it. Whether the report and the invoice were shared
 * is shown from their own steps (Modules 6 and 7 fill them in later). Numbers come from the pattern in Settings > Projects. Kept free of Next.js imports.
 */
import { eq } from "drizzle-orm";
import { todayInIndia } from "@/lib/tickets";
import type { DB } from "./client";
import { completeStepsByKey, doerOf, recordEvent } from "./project-writer";
import { takeProjectNumber } from "./project-numbers";
import { UserFacingError } from "./quote-writer";
import { appUsers, projectDeliveries, projects } from "./schema";

export const DELIVERY_ENTITY = "project_delivery";
const isoDay = /^\d{4}-\d{2}-\d{2}$/;

export interface DeliveryInput {
  projectId: string;
  deliveredOn: string;
  /** app_users.id of who sent it; empty = the person recording it. */
  sentBy: string | null;
  itemsNote: string;
  note: string;
}

export async function recordDelivery(db: DB, input: DeliveryInput, userId: string, today: string = todayInIndia()) {
  if (!isoDay.test(input.deliveredOn)) throw new UserFacingError("Please choose the delivery date.");
  if (input.deliveredOn > today) throw new UserFacingError("The delivery date can't be in the future.");
  const itemsNote = input.itemsNote.replace(/\s+/g, " ").trim().slice(0, 1000);
  if (itemsNote.length < 3) throw new UserFacingError("Please write what was sent.");
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, input.projectId)).for("update");
    if (!p) throw new UserFacingError("This project could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled.");
    const by = await doerOf(tx, userId);
    let sender = by;
    if (input.sentBy && input.sentBy !== userId) {
      const [u] = await tx.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, input.sentBy));
      if (!u) throw new UserFacingError("The person who sent it could not be found.");
      sender = { id: u.id, name: u.n };
    }
    const number = await takeProjectNumber(tx, "DELIVERY", p.deptCode, input.deliveredOn);
    const [d] = await tx
      .insert(projectDeliveries)
      .values({ projectId: p.id, number, deliveredOn: input.deliveredOn, sentBy: sender.id, sentByName: sender.name, itemsNote, note: input.note.replace(/\s+/g, " ").trim().slice(0, 1000) || null })
      .returning();
    await recordEvent(tx, p.id, { kind: "DELIVERY", summary: `Material out: delivery challan ${number} on ${input.deliveredOn}, sent by ${sender.name}.`, by, entity: { type: DELIVERY_ENTITY, id: d.id }, data: { deliveryId: d.id, number } });
    await completeStepsByKey(tx, p.id, ["material_out"], by, `Delivery challan ${number}.`);
    return { id: d.id, number };
  });
}
