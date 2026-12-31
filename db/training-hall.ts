/**
 * The hall and the attachments of a training programme (Module 10). A hall is held by a booking without a price in Venues, which Admin confirms or
 * declines there like any other request, so the calendar and the website never show the hall as free. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { withReason } from "../lib/reason";
import { todayInIndia } from "../lib/tickets";
import { datesText } from "../lib/training/rules";
import { isActive } from "../lib/venues/booking-rules";
import { slotLabel } from "../lib/venues/slots";
import { adminPeople } from "./admin-jobs";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, files, venueBookings, venueHalls } from "./schema";
import { trnProgrammeFiles, trnProgrammes } from "./schema-training";
import { mustTraining, needReason, trnLog, type TrnUser } from "./training-common";
import { cancelBooking, createInternalHold } from "./venue-booking-writer";

/** The programme's hall while it is asked for or confirmed; null when none is held. */
export async function heldHall(db: DB | Tx, bookingId: string | null) {
  if (!bookingId) return null;
  const [b] = await db
    .select({ id: venueBookings.id, bookingNo: venueBookings.bookingNo, status: venueBookings.status, hall: venueHalls.name, startTime: venueBookings.startTime, endTime: venueBookings.endTime, why: venueBookings.declinedReason, cancelled: venueBookings.cancelReason })
    .from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.id, bookingId));
  return b ? { ...b, live: isActive(b.status) || b.status === "COMPLETED" } : null;
}

export async function holdHall(db: DB, me: TrnUser, programmeId: string, v: { hallId: string; startTime: string | null; endTime: string | null }, now = new Date()): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, programmeId)).for("update");
    if (!p) throw new UserFacingError("This programme could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This programme was cancelled.");
    if (p.endsOn < todayInIndia(now)) throw new UserFacingError("This programme is over.");
    if ((await heldHall(tx, p.venueBookingId))?.live) throw new UserFacingError("A hall is already held for this programme. Release it first.");
    const [u] = await tx.select({ n: appUsers.fullName, email: appUsers.email }).from(appUsers).where(eq(appUsers.id, me.id));
    const b = await createInternalHold(tx, { hallId: v.hallId, eventStart: p.startsOn, eventEnd: p.endsOn, startTime: v.startTime, endTime: v.endTime, eventName: p.title, guests: p.seats, department: "Skill Development", contact: u?.n ?? "Skill Development", email: u?.email ?? "", notes: `Training programme ${p.number}` }, { name: u?.n ?? "Skill Development", userId: me.id }, now);
    await tx.update(trnProgrammes).set({ venueBookingId: b.id, updatedAt: new Date() }).where(eq(trnProgrammes.id, p.id));
    const time = b.startTime && b.endTime ? `, ${slotLabel(b.startTime, b.endTime)}` : "";
    await trnLog(tx, { kind: "programme", id: p.id }, "hall", `Asked Admin for ${b.hall} (${b.bookingNo}), ${datesText(p.startsOn, p.endsOn)}${time}.`, me.id);
    await sendNotices(tx, "training", (await adminPeople(tx)).filter((id) => id !== me.id).map((userId) => ({ userId, title: `Hall asked for a programme: ${b.hall}`, body: `${p.title}, ${datesText(p.startsOn, p.endsOn)}${time}. No charge. Please approve or decline ${b.bookingNo} in Venues.`, link: "/venues/bookings?status=REQUESTED", key: `hall:${b.id}` })));
  });
}

export async function releaseHall(db: DB | Tx, me: TrnUser, programmeId: string, reason: string, now = new Date()): Promise<void> {
  mustTraining(me, "training.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, programmeId)).for("update");
    const held = p ? await heldHall(tx, p.venueBookingId) : null;
    if (!p || !held?.live) throw new UserFacingError("No hall is held for this programme.");
    if (held.status === "COMPLETED") throw new UserFacingError("The hall was already used.");
    const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
    await cancelBooking(tx as unknown as DB, held.id, { reason: why, refundPaise: 0 }, { name: u?.n ?? "Skill Development", userId: me.id }, now);
    await trnLog(tx, { kind: "programme", id: p.id }, "hall", withReason(`Released ${held.hall} (${held.bookingNo}).`, why), me.id);
  });
}

/** The flyer, the mail or any paper of a programme. The files were uploaded with the shared box; only those not kept anywhere else are taken. */
export async function addProgrammeFiles(db: DB, me: TrnUser, programmeId: string, fileIds: string[]): Promise<void> {
  mustTraining(me, "training.manage");
  const ids = [...new Set(fileIds)];
  if (!ids.length) throw new UserFacingError("Please choose a file.");
  await db.transaction(async (tx) => {
    const [p] = await tx.select({ id: trnProgrammes.id }).from(trnProgrammes).where(eq(trnProgrammes.id, programmeId));
    if (!p) throw new UserFacingError("This programme could not be found.");
    const found = await tx.select({ id: files.id, name: files.fileName }).from(files).where(and(inArray(files.id, ids), eq(files.kind, "CRM")));
    if (found.length !== ids.length) throw new UserFacingError("A file could not be found. Please upload it again.");
    await tx.insert(trnProgrammeFiles).values(ids.map((fileId) => ({ programmeId, fileId, addedBy: me.id })));
    await trnLog(tx, { kind: "programme", id: programmeId }, "file", `Added ${found.map((f) => f.name).join(", ")}.`, me.id);
  });
}

export async function removeProgrammeFile(db: DB, me: TrnUser, id: number): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction(async (tx) => {
    const [r] = await tx.update(trnProgrammeFiles).set({ removedAt: new Date() }).where(and(eq(trnProgrammeFiles.id, id), isNull(trnProgrammeFiles.removedAt))).returning();
    if (!r) throw new UserFacingError("This file was already removed.");
    const [f] = await tx.select({ name: files.fileName }).from(files).where(eq(files.id, r.fileId));
    await trnLog(tx, { kind: "programme", id: r.programmeId }, "file", `Removed ${f?.name ?? "a file"}.`, me.id);
  });
}
