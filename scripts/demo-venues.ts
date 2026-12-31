/**
 * Venues demo: the website's six halls (three shown on the website), and a few dates set by staff so
 * the calendar has something to show.
 */
import { eq } from "drizzle-orm";
import type { DB, Tx } from "../db/client";
import { settings, venueBookings, venueDays, venueHalls, venuePayments } from "../db/schema";
import { approveBooking, cancelBooking, completeBooking, createStaffBooking, createWebsiteBooking, declineBooking } from "../db/venue-booking-writer";
import { confirmOnlinePayment, recordOfflinePayment } from "../db/venue-payment-writer";
import { venueEvery15Minutes } from "../lib/venues/jobs";
import { todayInIndia } from "../lib/tickets";
import { ensureVenueHalls } from "../lib/venues/halls-seed";
import { addDaysTo, weekday } from "../lib/venues/rules";
import type { DemoCompany } from "./demo-company";

export async function loadVenueDemo(db: DB | Tx, company: DemoCompany, today = todayInIndia()) {
  await ensureVenueHalls(db, company === "acdri" ? "Rate card 1 Dec 2026 – 31 Mar 2027" : "Sample rates");
  // The demo pays online (a simulated Razorpay without keys), so its bookings show every flow. Sample
  // bank details are filled in, so switching online payments off (Settings > Website) shows the
  // request-and-bank-transfer flow straight away. A real copy starts with online payments off.
  await db
    .update(settings)
    .set({ venueOnlinePayments: true, venueRequestHoldDays: 3, venueBankAccountName: "Sample Account (demo)", venueBankName: "Sample Bank", venueBankBranch: "Chinchwad, Pune", venueBankAccountNo: "000123456789", venueBankIfsc: "SMPL0000123", venueUpiId: "sample-venues@upi" })
    .where(eq(settings.id, 1));
  const halls = new Map((await db.select({ id: venueHalls.id, slug: venueHalls.slug }).from(venueHalls)).map((h) => [h.slug, h.id]));
  const nextSat = addDaysTo(today, ((6 - weekday(today) + 7) % 7) + 7);
  // On a Wednesday that Saturday is the blocked day (today + 10): use the one after.
  const saturday = nextSat === addDaysTo(today, 10) ? addDaysTo(nextSat, 7) : nextSat;
  await db.insert(venueDays).values([
    { hallId: halls.get("auditorium")!, date: addDaysTo(today, 10), status: "BLOCKED", reason: "AC servicing", updatedBy: "Demo" },
    { hallId: halls.get("training-seminar-hall")!, date: addDaysTo(today, 4), status: "STAFF_HOLD", reason: "Internal CAD/CAM training", updatedBy: "Demo" },
    { hallId: halls.get("training-seminar-hall")!, date: addDaysTo(today, 5), status: "STAFF_HOLD", reason: "Internal CAD/CAM training", updatedBy: "Demo" },
    { hallId: halls.get("auditorium")!, date: saturday, status: "OPEN", tierPrices: [{ hours: 4, pricePaise: 1200000 }, { hours: 8, pricePaise: 2100000 }], priceNote: "Weekend rate", updatedBy: "Demo" },
  ]);
}

/**
 * Venue bookings in every status, made through the real booking and payment code (so the history,
 * emails and calendar match what staff will see): website pencils, a deposit, full payments (one
 * taking over another visitor's pay-later request), pay-later and staff requests waiting for approval, approval-mode
 * requests (requested, approved, advance paid, declined), two time slots sharing a day in one hall, a cancellation with
 * a refund, an expired hold and a completed event. Online payments are recorded as the webhook would; no money moves.
 */
export async function loadVenueBookingsDemo(dbx: DB | Tx, today = todayInIndia()) {
  const db = dbx as DB;
  const halls = new Map((await db.select({ id: venueHalls.id, slug: venueHalls.slug }).from(venueHalls)).map((h) => [h.slug, h.id]));
  const at = (d: string, hhmm = "11:00") => new Date(`${d}T${hhmm}:00+05:30`);
  const now = at(today, "09:30");
  const d = (n: number) => addDaysTo(today, n);
  const ADMIN = { name: "Kavita Rao (Admin)", userId: null };
  const ACCOUNTS = { name: "Accounts (demo)", userId: null };
  const STAFF = { name: "Venue desk (demo)", userId: null };
  let orderNo = 0;

  type Who = { company: string; gstin?: string; contact: string; email: string; phone: string };
  const DEMO_AUTO: Who = { company: "Demo Auto Components Pvt Ltd", gstin: "27AAKCS1234F1Z5", contact: "Rohan Kulkarni", email: "rohan.k@demo-auto.example", phone: "9000100012" };
  const DECCAN: Who = { company: "Deccan Polymers LLP", gstin: "27AAJFD5678K1ZQ", contact: "Sneha Joshi", email: "sneha@deccanpolymers.example", phone: "9000100019" };
  const EXPO: Who = { company: "Pune Auto Expo Organisers", contact: "Meera Gokhale", email: "meera@puneautoexpo.example", phone: "9000100034" };
  const EVCLUB: Who = { company: "Maharashtra EV Club", contact: "Arjun Patwardhan", email: "arjun@mhevclub.example", phone: "9000100035" };
  const TOOLING: Who = { company: "Bhosari Tooling Cluster", contact: "Sanjay Bhide", email: "sanjay@bhosaritools.example", phone: "9000100036" };
  const INST: Who = { company: "Institute of Production Engineers, Pune", contact: "Dr. Anjali Kale", email: "events@ipe-pune.example", phone: "9000100037" };

  const web = (hall: string, start: string, end: string, choice: "later" | "part" | "full", who: Who, event: string, extra: { tierHours?: number; startTime?: string; depositAmount?: number; guests?: number; layout?: string } = {}, when = now) =>
    createWebsiteBooking(
      db,
      {
        hallSlug: hall,
        eventStartDate: start,
        eventEndDate: end,
        paymentChoice: choice,
        depositAmount: extra.depositAmount,
        tierHours: extra.tierHours,
        startTime: extra.startTime,
        company: { name: who.company, gstin: who.gstin ?? "", address: "Pune", state: "Maharashtra", pincode: "411001" },
        contact: { name: who.contact, email: who.email, phone: who.phone },
        event: { name: event, description: "" },
        guests: extra.guests,
        layout: extra.layout ?? "",
        needs: "",
      },
      when,
    );
  /** As the webhook would: the order's payment arrives. */
  const payOnline = async (paymentId: string, when: Date) => {
    const order = `order_demo_${String(++orderNo).padStart(3, "0")}`;
    const [p] = await db.update(venuePayments).set({ razorpayOrderId: order }).where(eq(venuePayments.id, paymentId)).returning();
    await confirmOnlinePayment(db, { orderId: order, paymentId: `pay_demo_${String(orderNo).padStart(3, "0")}`, amountPaise: p.amountPaise, currency: "INR" }, when);
  };
  const staff = (hall: string, start: string, end: string, who: Who, event: string, extra: { tierHours?: number; startTime?: string; endTime?: string; meal?: boolean } = {}, when = now) =>
    createStaffBooking(db, { hallId: halls.get(hall)!, eventStart: start, eventEnd: end, tierHours: extra.tierHours ?? null, startTime: extra.startTime ?? null, endTime: extra.endTime ?? null, mealIncluded: extra.meal ?? false, customerId: null, companyName: who.company, gstin: who.gstin ?? "", contactName: who.contact, email: who.email, phone: who.phone, eventName: event, layout: "", guests: null, needs: "", notes: "Called the venue desk" }, STAFF, when);

  // Completed: an auditorium seminar three weeks ago, paid in full online.
  const past = d(-21);
  const done = await web("auditorium", past, past, "full", INST, "Seminar on Industry 4.0", { tierHours: 8, startTime: "09:00", guests: 180, layout: "Theatre" }, at(d(-40)));
  await payOnline(done.payment!.paymentId, at(d(-40), "11:05"));
  await completeBooking(db, done.booking.id, ADMIN, now);

  // Expired: a pay-later request on the exhibition centre made five days ago and never approved.
  await web("exhibition-centre", d(30), d(31), "later", TOOLING, "Tooling and dies showcase", {}, at(d(-5)));

  // Released + confirmed: one visitor asks to pay later, another pays in full for the same dates and takes them.
  await web("exhibition-centre", d(20), d(22), "later", EVCLUB, "EV components fair", {}, at(d(-2)));
  const full = await web("exhibition-centre", d(20), d(22), "full", EXPO, "Pune Auto Expo 2027", { guests: 2000 }, at(d(-1)));
  await payOnline(full.payment!.paymentId, at(d(-1), "11:04"));

  // Pay later (a request waiting for approval), and a pencil with a deposit paid online.
  await web("exhibition-centre", d(40), d(41), "later", DEMO_AUTO, "Dealer and supplier meet");
  const dep = await web("exhibition-centre", d(60), d(62), "part", DECCAN, "Polymers in mobility expo", { depositAmount: 450000 });
  await payOnline(dep.payment!.paymentId, at(today, "09:35"));

  // Confirmed: an auditorium half-day, paid in full online.
  const aud = await web("auditorium", d(14), d(14), "full", DEMO_AUTO, "Quality circle convention", { tierHours: 4, startTime: "10:00", guests: 120, layout: "Theatre" });
  await payOnline(aud.payment!.paymentId, at(today, "09:40"));

  // Staff bookings wait for approval. One includes a meal; one is approved, then cancelled after an advance (refund to pay back).
  await staff("auditorium", d(7), d(7), EVCLUB, "Members' evening", { startTime: "14:00", endTime: "16:30", meal: true });
  const cancelMe = await staff("training-seminar-hall", d(33), d(33), TOOLING, "Operator training", { tierHours: 8, startTime: "09:00" });
  await approveBooking(db, cancelMe.id, ADMIN, now, "Demo approval");
  await recordOfflinePayment(db, cancelMe.id, { amountPaise: 500000, method: "UPI", reference: "UPI 4029 1183 7712", paidOn: today, note: "Advance" }, ACCOUNTS, now);
  await cancelBooking(db, cancelMe.id, { reason: "Training moved to their own premises", refundPaise: null }, STAFF, now);
  // Time slots: Meeting Room 1 takes two bookings on the same day, as long as their times don't overlap (10:00 to 12:00 and 2:30 to 3:30 pm).
  const board = await staff("meeting-room-1", d(2), d(2), DECCAN, "Board meeting", { startTime: "10:00", endTime: "12:00" });
  await approveBooking(db, board.id, ADMIN, now, "Demo approval");
  await staff("meeting-room-1", d(2), d(2), DEMO_AUTO, "Vendor review", { startTime: "14:30", endTime: "15:30" });

  // Approval mode (the setting is switched on just for these, then back): requested, approved, advance paid, declined.
  const [s0] = await db.select({ mode: settings.venuePaymentMode }).from(settings).where(eq(settings.id, 1));
  await db.update(settings).set({ venuePaymentMode: "AFTER_APPROVAL" }).where(eq(settings.id, 1));
  await web("training-seminar-hall", d(18), d(18), "full", INST, "Faculty development programme", { tierHours: 8, startTime: "09:00", guests: 40 });
  const appr = await web("auditorium", d(21), d(21), "full", EXPO, "Exhibitor briefing", { tierHours: 4, startTime: "15:00", guests: 90 });
  await approveBooking(db, appr.booking.id, ADMIN, now, "Demo approval");
  const adv = await web("training-seminar-hall", d(28), d(28), "full", DEMO_AUTO, "Supplier quality workshop", { tierHours: 8, startTime: "09:00", guests: 35 });
  await approveBooking(db, adv.booking.id, ADMIN, now, "Demo approval");
  const [advB] = await db.select({ total: venueBookings.totalPaise }).from(venueBookings).where(eq(venueBookings.id, adv.booking.id));
  await recordOfflinePayment(db, adv.booking.id, { amountPaise: Math.ceil(advB.total / 2 / 100) * 100, method: "BANK", reference: "NEFT UTIB0000412 88123", paidOn: today, note: "" }, ACCOUNTS, now);
  const dec = await web("exhibition-centre", d(50), d(51), "full", EVCLUB, "EV test drive weekend");
  await declineBooking(db, dec.booking.id, "Those dates are kept for our annual expo set-up.", ADMIN, now);
  await db.update(settings).set({ venuePaymentMode: s0.mode }).where(eq(settings.id, 1));

  // The 15-minute job: the five-day-old pay-later request lapses (and nothing else is due yet).
  await venueEvery15Minutes(db, now);
}
