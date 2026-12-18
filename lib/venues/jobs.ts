/**
 * Venue jobs. Every 15 minutes: paying windows that ran out, pencils and approvals that lapsed
 * unpaid (dates freed, anything paid refunded), requests whose hold ended before anyone approved
 * them (online payments off), and "hold expiring soon" emails. Daily: event and
 * balance-due reminders. Each step claims its rows, so a job running twice does nothing twice.
 */
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { settings, venueBookings, venuePayments } from "@/db/schema";
import { addEvent, freeDays, planRefunds, SYSTEM } from "@/db/venue-booking-writer";
import { sendPendingOnlineRefunds } from "@/db/venue-payment-writer";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { addDaysTo } from "./rules";
import { notifyBooking } from "./notify";

export async function venueEvery15Minutes(db: DB, now: Date) {
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const out = { paymentsTimedOut: 0, pencilsExpired: 0, approvalsLapsed: 0, requestsLapsed: 0, expiringSent: 0, refundsSent: 0 };

  // 1. Paying windows that ran out: the visitor didn't finish paying, so the dates are free again.
  const paying = await db.select({ id: venueBookings.id }).from(venueBookings).where(and(eq(venueBookings.status, "PAYING"), lte(venueBookings.holdExpiresAt, now)));
  for (const { id } of paying) {
    const done = await db.transaction(async (tx) => {
      const [b] = await tx.update(venueBookings).set({ status: "EXPIRED", holdExpiresAt: null, updatedAt: now }).where(and(eq(venueBookings.id, id), eq(venueBookings.status, "PAYING"))).returning();
      if (!b) return false;
      await freeDays(tx, id);
      await tx.update(venuePayments).set({ status: "FAILED", note: "Not paid within the paying window" }).where(and(eq(venuePayments.bookingId, id), eq(venuePayments.status, "CREATED")));
      await addEvent(tx, id, "EXPIRED", "Payment wasn't completed in time; the dates are free again", "System");
      return true;
    });
    if (done) out.paymentsTimedOut++;
  }

  // 2. Pencils past their hold (pay later: the hold time; deposit paid: the balance due date). Deposits are refunded.
  const pencils = await db.select({ id: venueBookings.id }).from(venueBookings).where(and(eq(venueBookings.status, "PENCIL"), lte(venueBookings.pencilExpiresAt, now)));
  for (const { id } of pencils) {
    if (await lapse(db, id, "PENCIL", now, "Pencil hold ended unpaid; the dates are free again")) out.pencilsExpired++;
  }

  // 3. Approved but not paid by the pay-by date.
  const approved = await db.select({ id: venueBookings.id }).from(venueBookings).where(and(eq(venueBookings.status, "APPROVED"), lte(venueBookings.payByAt, now)));
  for (const { id } of approved) {
    if (await lapse(db, id, "APPROVED", now, "Not paid by the pay-by date after approval; the dates are free again")) out.approvalsLapsed++;
  }

  // 3b. Requests holding dates (made with online payments off) that nobody approved in time.
  const requests = await db.select({ id: venueBookings.id }).from(venueBookings).where(and(eq(venueBookings.status, "REQUESTED"), lte(venueBookings.pencilExpiresAt, now)));
  for (const { id } of requests) {
    if (await lapse(db, id, "REQUESTED", now, "The request wasn't approved before its hold ended; the dates are free again")) out.requestsLapsed++;
  }

  // 4. "Hold expiring soon", once per hold.
  if (s.venuePencilRemindHours > 0) {
    const soon = new Date(now.getTime() + s.venuePencilRemindHours * 3600_000);
    const due = await db
      .update(venueBookings)
      .set({ expiringSentAt: now })
      .where(and(eq(venueBookings.status, "PENCIL"), isNull(venueBookings.expiringSentAt), lte(venueBookings.pencilExpiresAt, soon), sql`${venueBookings.pencilExpiresAt} > ${now}`))
      .returning({ id: venueBookings.id, until: venueBookings.pencilExpiresAt });
    for (const b of due) {
      await notifyBooking(db, b.id, "expiring", { once: b.until?.toISOString() });
      out.expiringSent++;
    }
  }

  out.refundsSent = await sendPendingOnlineRefunds(db, now);
  return out;
}

/** A pencil, request or approval that lapsed: expired, dates freed, whatever was paid refunded in full. */
async function lapse(db: DB, id: string, from: "PENCIL" | "APPROVED" | "REQUESTED", now: Date, message: string) {
  const b = await db.transaction(async (tx) => {
    const [b] = await tx
      .update(venueBookings)
      .set({ status: "EXPIRED", updatedAt: now })
      .where(and(eq(venueBookings.id, id), eq(venueBookings.status, from)))
      .returning();
    if (!b) return null;
    await freeDays(tx, id);
    if (b.amountPaidPaise > 0) {
      await tx.update(venueBookings).set({ refundDuePaise: b.amountPaidPaise }).where(eq(venueBookings.id, id));
      await planRefunds(tx, b, b.amountPaidPaise, "EXPIRED", SYSTEM);
    }
    await addEvent(tx, id, "EXPIRED", b.amountPaidPaise > 0 ? `${message}. Everything paid is refunded.` : message, "System");
    return b;
  });
  if (!b) return false;
  await notifyBooking(db, id, from === "REQUESTED" ? "request_expired" : "expired");
  return true;
}

/** Daily: event reminders and balance-due reminders (each once per booking). */
export async function venueDaily(db: DB, now: Date) {
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const today = todayInIndia(now);
  let events = 0;
  let balances = 0;
  if (s.venueEventReminderDays > 0) {
    const upto = addDaysTo(today, s.venueEventReminderDays);
    const rows = await db
      .update(venueBookings)
      .set({ eventReminderAt: now })
      .where(and(inArray(venueBookings.status, ["CONFIRMED", "ADVANCE_PAID"]), isNull(venueBookings.eventReminderAt), sql`${venueBookings.eventStart} between ${today} and ${upto}`))
      .returning({ id: venueBookings.id });
    for (const r of rows) {
      await notifyBooking(db, r.id, "event_reminder");
      events++;
    }
  }
  // Balance due within 3 days: a pencil with a deposit, or an advance-paid booking.
  const soon = new Date(now.getTime() + 3 * 86400_000);
  const due = await db
    .update(venueBookings)
    .set({ balanceReminderAt: now })
    .where(
      and(
        isNull(venueBookings.balanceReminderAt),
        sql`${venueBookings.amountPaidPaise} > 0 and ${venueBookings.amountPaidPaise} < ${venueBookings.totalPaise}`,
        sql`((${venueBookings.status} = 'PENCIL' and ${venueBookings.pencilExpiresAt} <= ${soon}) or (${venueBookings.status} = 'ADVANCE_PAID' and ${venueBookings.payByAt} <= ${soon}))`,
      ),
    )
    .returning({ id: venueBookings.id, by: venueBookings.payByAt, pencil: venueBookings.pencilExpiresAt });
  for (const r of due) {
    await notifyBooking(db, r.id, "balance_due");
    await addEvent(db, r.id, "REMINDER", `Balance reminder sent (due ${formatDate((r.by ?? r.pencil)!)})`, "System");
    balances++;
  }
  return { eventReminders: events, balanceReminders: balances };
}
