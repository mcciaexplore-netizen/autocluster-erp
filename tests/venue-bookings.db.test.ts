/**
 * Phase 5: venue bookings. Making them (website and staff), the date lock under load, the full-payment
 * takeover of a pencil, holds that expire (with one "expiring" email), refund slabs, approval mode
 * and its split rule, and the signed website calls with the simulated Razorpay.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { saveRole } from "@/db/role-writer";
import { approveBooking, cancelBooking, cancelPreview, createStaffBooking, createWebsiteBooking, declineBooking, DatesTakenError, extendHold } from "@/db/venue-booking-writer";
import { confirmOnlinePayment, recordOfflinePayment } from "@/db/venue-payment-writer";
import { DEFAULT_ROLES, SPLIT_PAIR } from "@/lib/auth/permissions";
import { handlePublicRequest } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { venueEvery15Minutes } from "@/lib/venues/jobs";
import { venueBookingEmail } from "@/lib/venues/notify";
import { publicBooking, publicBookingRules, publicCreateBooking, publicPaymentOrder, publicRangeCheck, publicSimulatePayment } from "@/lib/venues/public-bookings";
import { setGateway, simulatedGateway } from "@/lib/venues/razorpay";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const D = (n: number) => addDaysTo(TODAY, n);
const NOW = new Date();
const hall = async (slug: string) => (await db.select().from(s.venueHalls).where(eq(s.venueHalls.slug, slug)))[0];
const booking = async (id: string) => (await db.select().from(s.venueBookings).where(eq(s.venueBookings.id, id)))[0];
const days = async (bookingId: string) => (await db.select().from(s.venueDays).where(eq(s.venueDays.bookingId, bookingId))).sort((a, b) => a.date.localeCompare(b.date));
const ADMIN = { name: "Asha Admin", userId: null as string | null };

const web = (o: Partial<WebsiteBookingInput> & { hallSlug: string; eventStartDate: string; eventEndDate: string; paymentChoice: "later" | "part" | "full" }): WebsiteBookingInput => ({
  company: { name: "Test Expo Pvt Ltd", gstin: "", address: "", state: "", pincode: "" },
  contact: { name: "Riya Test", email: "riya@test.example", phone: "9822000000" },
  event: { name: "Test expo", description: "" },
  ...o,
});
const staffInput = (hallId: string, date: string, holdUntil: string) => ({ hallId, eventStart: date, eventEnd: date, tierHours: 4, startTime: "10:00", holdUntil, customerId: null, companyName: "Phone Co", gstin: "", contactName: "Caller", email: "caller@test.example", phone: "9822000001", eventName: "Meeting", layout: "", guests: null, needs: "", notes: "" });

/** As Razorpay's webhook would: the payment for an order. */
async function payOrder(paymentRowId: string, when = NOW, amount?: number) {
  const orderId = `order_t_${paymentRowId.slice(0, 8)}`;
  const [p] = await db.update(s.venuePayments).set({ razorpayOrderId: orderId }).where(eq(s.venuePayments.id, paymentRowId)).returning();
  return confirmOnlinePayment(db, { orderId, paymentId: `pay_t_${paymentRowId.slice(0, 8)}`, amountPaise: amount ?? p.amountPaise, currency: "INR" }, when);
}

describe.skipIf(skip)("Venue bookings (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
  });
  afterEach(() => setGateway(null));

  it("a website pencil on the exhibition centre holds the event days plus a set-up day each side, priced as the rate card", async () => {
    const r = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(120), eventEndDate: D(121), paymentChoice: "later" }), NOW);
    expect(r.payment).toBeNull();
    const b = r.booking;
    expect([b.status, b.blockedStart, b.blockedEnd]).toEqual(["PENCIL", D(119), D(122)]);
    // 2 event days × ₹5,00,000 + 2 set-up days × ₹2,20,000 = ₹14,40,000; GST 18% = ₹2,59,200.
    expect([b.subtotalPaise, b.gstPaise, b.totalPaise]).toEqual([144000000, 25920000, 169920000]);
    expect((await days(b.id)).map((d) => `${d.date}:${d.status}`)).toEqual([D(119), D(120), D(121), D(122)].map((d) => `${d}:PENCILLED`));
    expect(Math.round((b.pencilExpiresAt!.getTime() - NOW.getTime()) / 3600_000)).toBe(48);
    const emails = await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, b.id));
    expect(emails.map((e) => [e.kind, e.status])).toEqual([["venue-received", "SKIPPED"]]);
    // Pencil booking is a per-hall setting (on by default): a hall with it turned off refuses pencils.
    await db.update(s.venueHalls).set({ pencilAllowed: false }).where(eq(s.venueHalls.slug, "auditorium"));
    await expect(createWebsiteBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(120), eventEndDate: D(120), paymentChoice: "later", tierHours: 4, startTime: "10:00" }), NOW)).rejects.toThrow("Holding dates (pencil booking) isn't available for the Auditorium");
  });

  it("two bookings for the same slot at the same moment: exactly one wins, the other is told which dates are gone", async () => {
    const aud = await hall("auditorium");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => createStaffBooking(db, staffInput(aud.id, D(130), D(125)), ADMIN, NOW)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(lost).toHaveLength(3);
    for (const l of lost) expect(l.reason).toBeInstanceOf(DatesTakenError);
    expect((await db.select().from(s.venueDays).where(and(eq(s.venueDays.hallId, aud.id), eq(s.venueDays.date, D(130))))).length).toBe(1);
  });

  it("paying in full takes over another visitor's pencil: theirs is released, this one confirmed; a second webhook does nothing", async () => {
    const a = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(140), eventEndDate: D(140), paymentChoice: "later" }), NOW);
    const b = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(140), eventEndDate: D(141), paymentChoice: "full", contact: { name: "Bo", email: "bo@test.example", phone: "9822000002" } }), NOW);
    expect(b.booking.status).toBe("PAYING");
    // While B pays, A still holds its dates; B holds only the free ones.
    expect((await days(a.booking.id)).length).toBe(3);
    const first = await payOrder(b.payment!.paymentId);
    expect(first).toMatchObject({ result: "recorded", status: "CONFIRMED" });
    expect((await booking(a.booking.id)).status).toBe("RELEASED");
    expect((await days(b.booking.id)).map((d) => d.status)).toEqual(["BOOKED", "BOOKED", "BOOKED", "BOOKED"]);
    expect(await days(a.booking.id)).toEqual([]);
    expect(await payOrder(b.payment!.paymentId)).toMatchObject({ result: "duplicate" });
    expect((await booking(b.booking.id)).amountPaidPaise).toBe((await booking(b.booking.id)).totalPaise);
  });

  it("a webhook with the wrong amount or an unknown order records nothing", async () => {
    const b = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(150), eventEndDate: D(150), paymentChoice: "full" }), NOW);
    expect(await payOrder(b.payment!.paymentId, NOW, 100)).toEqual({ result: "wrong-amount" });
    expect((await booking(b.booking.id)).status).toBe("PAYING");
    expect(await confirmOnlinePayment(db, { orderId: "order_nobody", paymentId: "pay_x", amountPaise: 100 }, NOW)).toEqual({ result: "unknown-order" });
  });

  it("a pencil gets one 'expiring' email, then lapses at its hold time and frees its dates", async () => {
    const b = (await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(160), eventEndDate: D(160), paymentChoice: "later" }), NOW)).booking;
    const expiring = async () => (await db.select().from(s.emailLog).where(and(eq(s.emailLog.bookingId, b.id), eq(s.emailLog.kind, "venue-expiring")))).length;
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 23 * 3600_000));
    expect(await expiring()).toBe(0);
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 25 * 3600_000));
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 26 * 3600_000));
    expect(await expiring()).toBe(1);
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 47.9 * 3600_000));
    expect((await booking(b.id)).status).toBe("PENCIL");
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 48 * 3600_000 + 1000));
    expect((await booking(b.id)).status).toBe("EXPIRED");
    expect(await days(b.id)).toEqual([]);
  });

  it("a paying window that runs out frees the dates; the payment arriving after that is refunded in full, not double-booked", async () => {
    const b = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(170), eventEndDate: D(170), paymentChoice: "full" }), NOW);
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 16 * 60_000));
    expect((await booking(b.booking.id)).status).toBe("EXPIRED");
    expect(await days(b.booking.id)).toEqual([]);
    expect(await payOrder(b.payment!.paymentId)).toMatchObject({ result: "refunded" });
    const r = await db.select().from(s.venueRefunds).where(eq(s.venueRefunds.bookingId, b.booking.id));
    expect(r.map((x) => [x.amountPaise, x.reason, x.method])).toEqual([[b.payment!.amountPaise, "LATE_PAYMENT", "ONLINE"]]);
  });

  it("refund slabs at the boundaries: 30 days before 90%, 29 days 50%, under 15 days 0%; the security deposit always comes back", async () => {
    const aud = await hall("auditorium");
    await db.delete(s.venueDays).where(eq(s.venueDays.hallId, aud.id));
    await db.update(s.venueHalls).set({ securityDepositPaise: 500000 }).where(eq(s.venueHalls.id, aud.id));
    const pct = async (n: number) => {
      const b = await createStaffBooking(db, staffInput(aud.id, D(n), D(1)), ADMIN, NOW);
      await recordOfflinePayment(db, b.id, { amountPaise: b.totalPaise, method: "BANK", reference: "UTR123", paidOn: TODAY, note: "" }, { name: "Acc", userId: null }, NOW);
      return cancelPreview(db, b.id, NOW);
    };
    // 4 hours ₹10,000 + GST ₹1,800 + security ₹5,000 = ₹16,800 paid.
    expect(await pct(30)).toMatchObject({ daysBefore: 30, pct: 90, refundPaise: Math.round(1180000 * 0.9) + 500000 });
    expect(await pct(29)).toMatchObject({ daysBefore: 29, pct: 50, refundPaise: 590000 + 500000 });
    expect(await pct(15)).toMatchObject({ pct: 50 });
    const p14 = await pct(14);
    expect(p14).toMatchObject({ pct: 0, refundPaise: 500000 });
  });

  it("cancelling plans the refund, frees the dates, and a changed refund keeps the policy amount in the history", async () => {
    const aud = await hall("auditorium");
    const b = await createStaffBooking(db, staffInput(aud.id, D(40), D(2)), ADMIN, NOW);
    await recordOfflinePayment(db, b.id, { amountPaise: 600000, method: "UPI", reference: "UPI99", paidOn: TODAY, note: "" }, { name: "Acc", userId: null }, NOW);
    await cancelBooking(db, b.id, { reason: "Customer called", refundPaise: 600000 }, ADMIN, NOW);
    const r = await db.select().from(s.venueRefunds).where(eq(s.venueRefunds.bookingId, b.id));
    expect(r.map((x) => [x.amountPaise, x.method, x.status])).toEqual([[600000, "OFFLINE", "PENDING"]]);
    expect(await days(b.id)).toEqual([]);
    const ev = await db.select().from(s.venueBookingEvents).where(and(eq(s.venueBookingEvents.bookingId, b.id), eq(s.venueBookingEvents.type, "CANCELLED")));
    expect(ev[0].message).toContain("(policy: ₹5,400, 90%)");
  });

  it("approval mode: a request, approved by one person, paid (an advance) by another; the approver can't record its payments", async () => {
    await db.update(s.settings).set({ venuePaymentMode: "AFTER_APPROVAL" });
    const tms = await db.insert(s.teamMembers).values([{ name: "Asha Approver" }, { name: "Ravi Accounts" }]).returning();
    const [u1, u2] = await db.insert(s.appUsers).values(tms.map((tm) => ({ teamMemberId: tm.id, fullName: tm.name }))).returning();
    const r = await createWebsiteBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(60), eventEndDate: D(60), paymentChoice: "full", tierHours: 8, startTime: "09:00" }), NOW);
    expect([r.booking.status, r.booking.paymentChoice, r.payment]).toEqual(["REQUESTED", "REQUEST", null]);
    expect((await days(r.booking.id))[0].status).toBe("PENCILLED");
    await expect(recordOfflinePayment(db, r.booking.id, { amountPaise: 100000, method: "CASH", reference: "", paidOn: TODAY, note: "" }, { name: u2.fullName, userId: u2.id }, NOW)).rejects.toThrow("isn't approved yet");
    const approver = { name: u1.fullName, userId: u1.id };
    const a = await approveBooking(db, r.booking.id, approver, NOW);
    expect(a.status).toBe("APPROVED");
    expect(Math.round((a.payByAt!.getTime() - NOW.getTime()) / 86400_000)).toBe(3);
    expect((await db.select().from(s.emailLog).where(and(eq(s.emailLog.bookingId, a.id), eq(s.emailLog.kind, "venue-approved")))).length).toBe(1);
    await expect(recordOfflinePayment(db, a.id, { amountPaise: 1062000, method: "BANK", reference: "UTR1", paidOn: TODAY, note: "" }, approver, NOW)).rejects.toThrow("someone else must record its payments");
    // Half of ₹21,240 is the smallest advance.
    const paid = await recordOfflinePayment(db, a.id, { amountPaise: 1062000, method: "BANK", reference: "UTR1", paidOn: TODAY, note: "" }, { name: u2.fullName, userId: u2.id }, NOW);
    expect(paid.status).toBe("ADVANCE_PAID");
    expect((await days(a.id))[0].status).toBe("BOOKED");
    await expect(extendHold(db, a.id, D(5), approver, NOW)).rejects.toThrow("Only a pencil, a request on hold or an approved booking");
  });

  it("approval mode: declining needs a reason the visitor sees, and frees the dates", async () => {
    await db.update(s.settings).set({ venuePaymentMode: "AFTER_APPROVAL" });
    const r = await createWebsiteBooking(db, web({ hallSlug: "training-seminar-hall", eventStartDate: D(61), eventEndDate: D(61), paymentChoice: "full", tierHours: 8, startTime: "09:00" }), NOW);
    await expect(declineBooking(db, r.booking.id, " ", ADMIN, NOW)).rejects.toThrow("Please give the reason");
    const d = await declineBooking(db, r.booking.id, "Under renovation that week", ADMIN, NOW);
    expect([d.status, d.declinedReason]).toEqual(["DECLINED", "Under renovation that week"]);
    expect(await days(d.id)).toEqual([]);
    // An approval that isn't paid by the pay-by date lapses.
    const r2 = await createWebsiteBooking(db, web({ hallSlug: "training-seminar-hall", eventStartDate: D(62), eventEndDate: D(62), paymentChoice: "full", tierHours: 4, startTime: "09:00" }), NOW);
    await approveBooking(db, r2.booking.id, ADMIN, NOW);
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 3 * 86400_000 + 60_000));
    expect((await booking(r2.booking.id)).status).toBe("EXPIRED");
  });

  it("online payments off: the website gets requests only, held for the hold days; approval sends the bank details; another person records the payment; no online payment starts", async () => {
    setGateway(simulatedGateway());
    await db.update(s.settings).set({ venueOnlinePayments: false, venueRequestHoldDays: 3, venuePaymentMode: "AT_BOOKING" });
    const rules = await publicBookingRules(db);
    expect(rules).toMatchObject({ paymentMode: "after-approval", offlinePayment: true, requestHoldDays: 3, onlinePayments: "off", razorpayKeyId: null });

    const tms = await db.insert(s.teamMembers).values([{ name: "Asha Approver" }, { name: "Ravi Accounts" }]).returning();
    const [u1, u2] = await db.insert(s.appUsers).values(tms.map((tm) => ({ teamMemberId: tm.id, fullName: tm.name }))).returning();
    // Whatever the visitor picks (even "pay in full"), it's a request with no payment.
    const r = await publicCreateBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(60), eventEndDate: D(60), paymentChoice: "full", tierHours: 8, startTime: "09:00" }), NOW);
    expect([r.status, r.payment]).toEqual(["REQUESTED", null]);
    expect(Math.round((Date.parse(r.pencilExpiresAt!) - NOW.getTime()) / 3600_000)).toBe(72);
    const b0 = (await db.select().from(s.venueBookings).where(eq(s.venueBookings.code, r.code)))[0];
    expect((await days(b0.id))[0].status).toBe("PENCILLED");
    expect((await db.select().from(s.emailLog).where(and(eq(s.emailLog.bookingId, b0.id), eq(s.emailLog.kind, "venue-received")))).length).toBe(1);
    expect((await venueBookingEmail(db, b0.id, "received"))!.mail.text).toContain("We hold these dates for you until");
    // The visitor's page: waiting, held, nothing to pay yet, no bank details yet.
    expect(await publicBooking(db, r.code)).toMatchObject({ status: "REQUESTED", canPay: false, payOffline: false, bankDetails: null, holdUntil: r.pencilExpiresAt });
    // The website's booking PDF needs the visitor's own details and the booking date.
    const pb = await publicBooking(db, r.code);
    expect(pb).toMatchObject({ companyName: expect.any(String), email: expect.any(String), phone: expect.any(String), createdAt: expect.any(String), updatedAt: expect.any(String) });
    expect(pb).toHaveProperty("gstin");
    expect(pb).toHaveProperty("companyState");
    await expect(publicPaymentOrder(db, r.code, null)).rejects.toThrow("Online payment isn't available");

    const approver = { name: u1.fullName, userId: u1.id };
    const a = await approveBooking(db, b0.id, approver, NOW);
    expect([a.status, a.pencilExpiresAt]).toEqual(["APPROVED", null]);
    expect(Math.round((a.payByAt!.getTime() - NOW.getTime()) / 86400_000)).toBe(3);
    const mails = await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, b0.id));
    expect(mails.map((m) => m.kind)).toContain("venue-approved_offline");
    expect(mails.map((m) => m.kind)).not.toContain("venue-approved");
    const approvedMail = (await venueBookingEmail(db, b0.id, "approved_offline"))!.mail.text;
    expect(approvedMail).toContain("Account number: 000123456789");
    expect(approvedMail).toContain("IFSC: SMPL0000123");
    expect(approvedMail).toContain("Please pay ₹21,240 by");
    expect(approvedMail).not.toContain("{");

    const seen = await publicBooking(db, r.code);
    expect(seen).toMatchObject({ status: "APPROVED", canPay: false, payOffline: true, duePaise: 2124000, paymentReference: r.bookingNo, bankDetails: { accountNumber: "000123456789", ifsc: "SMPL0000123", upiId: "sample-venues@upi" } });
    expect(seen!.statusHelp).toContain("bank transfer");
    await expect(publicPaymentOrder(db, r.code, null)).rejects.toThrow("Online payment isn't available");

    // Approval and payment stay apart.
    await expect(recordOfflinePayment(db, a.id, { amountPaise: 2124000, method: "BANK", reference: "UTR1", paidOn: TODAY, note: "" }, approver, NOW)).rejects.toThrow("someone else must record its payments");
    const paid = await recordOfflinePayment(db, a.id, { amountPaise: 2124000, method: "UPI", reference: "UPI 1234", paidOn: TODAY, note: "" }, { name: u2.fullName, userId: u2.id }, NOW);
    expect(paid.status).toBe("CONFIRMED");
    expect(await publicBooking(db, r.code)).toMatchObject({ status: "CONFIRMED", payOffline: false, bankDetails: null, hasConfirmation: true });
  });

  it("online payments off: a request nobody approves lapses after the hold (dates freed, one email); staff can extend it; pencilled dates can't be taken", async () => {
    await db.update(s.settings).set({ venueOnlinePayments: false, venueRequestHoldDays: 2 });
    const r = await createWebsiteBooking(db, web({ hallSlug: "training-seminar-hall", eventStartDate: D(40), eventEndDate: D(40), paymentChoice: "later", tierHours: 4, startTime: "09:00" }), NOW);
    expect(r.booking.status).toBe("REQUESTED");
    const r2 = await createWebsiteBooking(db, web({ hallSlug: "training-seminar-hall", eventStartDate: D(41), eventEndDate: D(41), paymentChoice: "full", tierHours: 4, startTime: "09:00" }), NOW);
    await extendHold(db, r2.booking.id, D(5), ADMIN, NOW);
    expect((await booking(r2.booking.id)).pencilExpiresAt!.toISOString()).toBe(new Date(`${D(5)}T23:59:59+05:30`).toISOString());

    const out = await venueEvery15Minutes(db, new Date(NOW.getTime() + 2 * 86400_000 + 60_000));
    expect(out.requestsLapsed).toBe(1);
    expect((await booking(r.booking.id)).status).toBe("EXPIRED");
    expect(await days(r.booking.id)).toEqual([]);
    expect((await booking(r2.booking.id)).status).toBe("REQUESTED");
    const mails = await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, r.booking.id));
    expect(mails.filter((m) => m.kind === "venue-request_expired")).toHaveLength(1);
    await venueEvery15Minutes(db, new Date(NOW.getTime() + 2 * 86400_000 + 120_000));
    expect((await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, r.booking.id))).filter((m) => m.kind === "venue-request_expired")).toHaveLength(1);

    // A staff pencil's dates: with online payments on they can be taken by paying in full; off, they're simply taken.
    const ex = await hall("exhibition-centre");
    await createStaffBooking(db, { ...staffInput(ex.id, D(70), D(60)), tierHours: null, startTime: null }, ADMIN, NOW);
    expect((await publicRangeCheck(db, "exhibition-centre", D(70), D(70), null, NOW)).state).toBe("unavailable");
    await db.update(s.settings).set({ venueOnlinePayments: true });
    expect((await publicRangeCheck(db, "exhibition-centre", D(70), D(70), null, NOW)).state).toBe("pencilled");
  });

  it("switching online payments back on brings back today's flow: pay in full opens an order, and requests in approval mode don't get a hold", async () => {
    setGateway(simulatedGateway());
    await db.update(s.settings).set({ venueOnlinePayments: true });
    expect(await publicBookingRules(db)).toMatchObject({ paymentMode: "at-booking", offlinePayment: false, onlinePayments: "simulated" });
    const r = await publicCreateBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(75), eventEndDate: D(75), paymentChoice: "full", tierHours: 4, startTime: "10:00" }), NOW);
    expect(r.status).toBe("PAYING");
    expect(r.payment?.simulated).toBe(true);
    await db.update(s.settings).set({ venuePaymentMode: "AFTER_APPROVAL" });
    const q = await createWebsiteBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(76), eventEndDate: D(76), paymentChoice: "full", tierHours: 4, startTime: "10:00" }), NOW);
    expect([q.booking.status, q.booking.pencilExpiresAt]).toEqual(["REQUESTED", null]);
    const a = await approveBooking(db, q.booking.id, ADMIN, NOW);
    expect((await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, a.id))).map((m) => m.kind)).toContain("venue-approved");
    expect(await publicBooking(db, q.booking.code)).toMatchObject({ status: "APPROVED", canPay: true, payOffline: false, bankDetails: null });
  });

  it("no role may approve bookings and record their payments; the default roles keep them apart", async () => {
    await expect(saveRole(db, null, { name: "Both", description: "", scopeOwnDepartments: false, permissions: [...SPLIT_PAIR, "venues.view"] })).rejects.toThrow("A role can't both approve venue bookings and record their payments");
    for (const r of DEFAULT_ROLES) expect(SPLIT_PAIR.every((p) => (r.permissions as string[]).includes(p)), r.name).toBe(false);
  });

  it("website calls: a full booking opens a (simulated) Razorpay order; the test payment confirms it; the visitor reads it by code", async () => {
    setGateway(simulatedGateway());
    const r = await publicCreateBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(70), eventEndDate: D(70), paymentChoice: "full", tierHours: 4, startTime: "10:00" }), NOW);
    expect(r.status).toBe("PAYING");
    expect(r.payment).toMatchObject({ amountPaise: 1180000, keyId: "rzp_test_simulated", simulated: true, purpose: "full" });
    expect(r.payment!.orderId).toMatch(/^order_sim_/);
    const v = await publicSimulatePayment(db, r.code, r.payment!.orderId, NOW);
    expect(v).toMatchObject({ ok: true, status: "CONFIRMED" });
    const seen = await publicBooking(db, r.code);
    expect(seen).toMatchObject({ bookingNo: r.bookingNo, status: "CONFIRMED", paidPaise: 1180000, duePaise: 0, canPay: false });
    expect(JSON.stringify(seen)).not.toContain("notes");
    expect(await publicBooking(db, "NOSUCHCODE")).toBeNull();
    // Without the simulated gateway, the test payment isn't there.
    setGateway({ ...simulatedGateway(), mode: "test" });
    expect(await publicSimulatePayment(db, r.code, r.payment!.orderId, NOW)).toMatchObject({ ok: false, status: 404 });
  });

  it("the signed POST /hall-bookings checks the form and answers in plain words", async () => {
    setGateway(simulatedGateway());
    const KEY = { keyId: "website-test", secret: "z".repeat(48) };
    const { websiteBookingSchema } = await import("@/lib/venues/booking-rules");
    const call = (body: unknown, key = "req-key-0001") => {
      const raw = JSON.stringify(body);
      const path = "/api/public/v1/hall-bookings";
      const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "POST", path, timestamp: Math.floor(Date.now() / 1000), visitorIp: "10.9.0.1", idempotencyKey: key, body: raw });
      return handlePublicRequest(db, { endpoint: "POST /hall-bookings", limit: "booking", create: true, schema: websiteBookingSchema }, async ({ body: b, now }) => ({ status: 201, body: await publicCreateBooking(db, b, now) }), new Request(`http://erp.test${path}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: raw }), {}, new Date(), KEY);
    };
    const bad = await call({ hallSlug: "auditorium", eventStartDate: D(80), eventEndDate: D(80), paymentChoice: "later", company: { name: "" }, contact: { name: "A", email: "x", phone: "1" }, event: { name: "" } });
    expect(bad.status).toBe(422);
    expect((await bad.json()).errors).toMatchObject({ "company.name": "Enter the company or organiser name.", "contact.email": "Enter an email address we can reply to." });
    const good = await call(web({ hallSlug: "exhibition-centre", eventStartDate: D(81), eventEndDate: D(81), paymentChoice: "later" }), "req-key-0002");
    expect(good.status).toBe(201);
    expect(await good.json()).toMatchObject({ status: "PENCIL", payment: null });
    const taken = await call(web({ hallSlug: "exhibition-centre", eventStartDate: D(81), eventEndDate: D(81), paymentChoice: "later" }), "req-key-0003");
    expect(taken.status).toBe(409);
    expect((await taken.json()).error).toContain("aren't free any more");
  });

  it("the visitor downloads the confirmation PDF by code over a signed GET, only once the booking is paid", async () => {
    setGateway(simulatedGateway());
    const KEY = { keyId: "website-test", secret: "z".repeat(48) };
    const { publicConfirmationPdf } = await import("@/lib/venues/public-bookings");
    const { fail, file } = await import("@/lib/public-api/server");
    const get = (code: string) => {
      const path = `/api/public/v1/hall-bookings/${code}/confirmation`;
      const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "GET", path, timestamp: Math.floor(Date.now() / 1000), visitorIp: "10.9.0.2", idempotencyKey: `k${Math.random().toString(36).slice(2, 12)}`, body: "" });
      return handlePublicRequest(db, { endpoint: "GET /hall-bookings/{code}/confirmation", limit: "read" }, async () => {
        const r = await publicConfirmationPdf(db, code);
        return r.ok ? file(r.pdf, r.name) : fail(r.status, r.message);
      }, new Request(`http://erp.test${path}`, { headers }), { code }, new Date(), KEY);
    };
    const pencil = await publicCreateBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(90), eventEndDate: D(90), paymentChoice: "later" }), NOW);
    expect(await publicBooking(db, pencil.code)).toMatchObject({ status: "PENCIL", hasConfirmation: false });
    const early = await get(pencil.code);
    expect(early.status).toBe(409);
    expect((await early.json()).error).toContain("ready once the booking is paid");

    const r = await publicCreateBooking(db, web({ hallSlug: "auditorium", eventStartDate: D(91), eventEndDate: D(91), paymentChoice: "full", tierHours: 4, startTime: "10:00" }), NOW);
    await publicSimulatePayment(db, r.code, r.payment!.orderId, NOW);
    expect(await publicBooking(db, r.code)).toMatchObject({ status: "CONFIRMED", hasConfirmation: true });
    const pdf = await get(r.code);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-disposition")).toContain(`Confirmation-${r.bookingNo.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`);
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
    expect((await get("NOSUCHCODE")).status).toBe(404);
  });
});
