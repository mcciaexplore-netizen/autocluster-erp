/**
 * Phase 6: venue payments. Razorpay's webhook (signature, amount, currency, received twice, unknown
 * orders, failures), online refunds sent once, refunds paid back by hand, and the security deposit.
 */
import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { cancelBooking, completeBooking, createWebsiteBooking } from "@/db/venue-booking-writer";
import { markRefundPaid, recordOfflinePayment, refundSecurityDeposit, sendPendingOnlineRefunds } from "@/db/venue-payment-writer";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { setGateway, simulatedGateway, type Gateway } from "@/lib/venues/razorpay";
import { handleRazorpayWebhook } from "@/lib/venues/razorpay-webhook";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const D = (n: number) => addDaysTo(TODAY, n);
const NOW = new Date();
const SECRET = "test-auth-secret";
const sign = (raw: string) => createHmac("sha256", createHmac("sha256", SECRET).update("simulated-razorpay").digest("hex")).update(raw).digest("hex");
const booking = async (id: string) => (await db.select().from(s.venueBookings).where(eq(s.venueBookings.id, id)))[0];
const ADMIN = { name: "Asha Admin", userId: null };

const web = (o: Partial<WebsiteBookingInput> & Pick<WebsiteBookingInput, "hallSlug" | "eventStartDate" | "eventEndDate" | "paymentChoice">): WebsiteBookingInput => ({
  company: { name: "Pay Test Pvt Ltd", gstin: "", address: "", state: "", pincode: "" },
  contact: { name: "Payer", email: "payer@test.example", phone: "9822000009" },
  event: { name: "Payment test", description: "" },
  ...o,
});

/** A booking waiting for its online payment, with its Razorpay order. */
async function paying(start: number, choice: "full" | "part" = "full") {
  const r = await createWebsiteBooking(db, web({ hallSlug: "exhibition-centre", eventStartDate: D(start), eventEndDate: D(start), paymentChoice: choice }), NOW);
  const orderId = `order_w_${r.booking.id.slice(0, 8)}`;
  await db.update(s.venuePayments).set({ razorpayOrderId: orderId }).where(eq(s.venuePayments.id, r.payment!.paymentId));
  return { id: r.booking.id, orderId, amount: r.payment!.amountPaise };
}
const event = (type: string, e: Record<string, unknown>) => JSON.stringify({ event: type, payload: { payment: { entity: e } } });
const deliver = (raw: string, sig = sign(raw)) => handleRazorpayWebhook(db, raw, sig, NOW);

describe.skipIf(skip)("Venue payments (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    setGateway(simulatedGateway(SECRET));
  });
  afterEach(() => setGateway(null));

  it("the webhook confirms a full payment once, however many times it arrives", async () => {
    const b = await paying(200);
    const raw = event("payment.captured", { id: "pay_w1", order_id: b.orderId, amount: b.amount, currency: "INR" });
    expect(await deliver(raw)).toEqual({ status: 200, body: { ok: true, result: "recorded" } });
    expect(await deliver(raw)).toEqual({ status: 200, body: { ok: true, result: "duplicate" } });
    // order.paid for the same payment is the same money.
    expect((await deliver(event("order.paid", { id: "pay_w1", order_id: b.orderId, amount: b.amount, currency: "INR" }))).body.result).toBe("duplicate");
    const row = await booking(b.id);
    expect([row.status, row.amountPaidPaise]).toEqual(["CONFIRMED", row.totalPaise]);
    expect((await db.select().from(s.venuePayments).where(and(eq(s.venuePayments.bookingId, b.id), eq(s.venuePayments.status, "PAID")))).length).toBe(1);
  });

  it("a wrong signature, the wrong amount or currency, or an order that isn't ours records nothing", async () => {
    const b = await paying(201);
    const raw = event("payment.captured", { id: "pay_w2", order_id: b.orderId, amount: b.amount, currency: "INR" });
    expect((await deliver(raw, "0".repeat(64))).status).toBe(400);
    expect((await handleRazorpayWebhook(db, raw, null, NOW)).status).toBe(400);
    expect((await deliver(event("payment.captured", { id: "pay_w2", order_id: b.orderId, amount: b.amount - 100, currency: "INR" }))).body.result).toBe("wrong-amount");
    expect((await deliver(event("payment.captured", { id: "pay_w2", order_id: b.orderId, amount: b.amount, currency: "USD" }))).body.result).toBe("wrong-amount");
    expect((await deliver(event("payment.captured", { id: "pay_w9", order_id: "order_elsewhere", amount: 100, currency: "INR" })))).toEqual({ status: 200, body: { ok: true, result: "unknown-order" } });
    expect((await booking(b.id)).status).toBe("PAYING");
    const ev = await db.select().from(s.venueBookingEvents).where(eq(s.venueBookingEvents.bookingId, b.id));
    expect(ev.filter((e) => e.message.includes("didn't match the order")).length).toBe(2);
  });

  it("a failed payment is noted on the booking; the visitor can still pay while the hold lasts", async () => {
    const b = await paying(202);
    expect((await deliver(event("payment.failed", { id: "pay_f", order_id: b.orderId, error_description: "Card declined" }))).body.result).toBe("noted");
    expect((await booking(b.id)).status).toBe("PAYING");
    const ev = await db.select().from(s.venueBookingEvents).where(eq(s.venueBookingEvents.bookingId, b.id));
    expect(ev.some((e) => e.message === "An online payment attempt failed: Card declined")).toBe(true);
    expect((await deliver(event("payment.captured", { id: "pay_ok", order_id: b.orderId, amount: b.amount, currency: "INR" }))).body.result).toBe("recorded");
  });

  it("cancelling an online-paid booking sends the refund to Razorpay once; a failed refund waits for Accounts", async () => {
    const calls: string[] = [];
    const flaky: Gateway = { ...simulatedGateway(SECRET), refund: async (o) => (calls.push(o.paymentId), { id: `rfnd_${calls.length}` }) };
    setGateway(flaky);
    const b = await paying(203);
    await deliver(event("payment.captured", { id: "pay_r1", order_id: b.orderId, amount: b.amount, currency: "INR" }));
    await cancelBooking(db, b.id, { reason: "Changed plans", refundPaise: null }, ADMIN, NOW);
    // Two jobs at once still refund once.
    const [n1, n2] = await Promise.all([sendPendingOnlineRefunds(db, NOW), sendPendingOnlineRefunds(db, NOW)]);
    expect(n1 + n2).toBe(1);
    expect(calls).toEqual(["pay_r1"]);
    const [r] = await db.select().from(s.venueRefunds).where(eq(s.venueRefunds.bookingId, b.id));
    expect([r.status, r.method, r.razorpayRefundId, r.amountPaise]).toEqual(["DONE", "ONLINE", "rfnd_1", Math.round((b.amount * 90) / 100)]);

    setGateway({ ...simulatedGateway(SECRET), refund: async () => Promise.reject(new Error("Razorpay said 400: insufficient balance")) });
    const b2 = await paying(204);
    await deliver(event("payment.captured", { id: "pay_r2", order_id: b2.orderId, amount: b2.amount, currency: "INR" }));
    await cancelBooking(db, b2.id, { reason: "Changed plans", refundPaise: 1000000 }, ADMIN, NOW);
    await sendPendingOnlineRefunds(db, NOW);
    const [f] = await db.select().from(s.venueRefunds).where(eq(s.venueRefunds.bookingId, b2.id));
    expect([f.status, f.note]).toEqual(["FAILED", "Razorpay said 400: insufficient balance"]);
    await expect(markRefundPaid(db, f.id, "x", ADMIN, NOW)).rejects.toThrow("Enter the reference");
    const done = await markRefundPaid(db, f.id, "NEFT 7712", ADMIN, NOW);
    expect([done.status, done.method, done.reference]).toEqual(["DONE", "OFFLINE", "NEFT 7712"]);
    await expect(markRefundPaid(db, f.id, "NEFT 7712", ADMIN, NOW)).rejects.toThrow("already done");
  });

  it("offline payments: never more than is due; the security deposit goes back once, after the event", async () => {
    const aud = (await db.select().from(s.venueHalls).where(eq(s.venueHalls.slug, "auditorium")))[0];
    await db.update(s.venueHalls).set({ securityDepositPaise: 500000 }).where(eq(s.venueHalls.id, aud.id));
    const past = D(-3);
    const r = await createWebsiteBooking(db, web({ hallSlug: "auditorium", eventStartDate: past, eventEndDate: past, paymentChoice: "full", tierHours: 4, startTime: "10:00" }), new Date(Date.now() - 10 * 86400_000));
    const id = r.booking.id;
    await db.update(s.venueBookings).set({ status: "PENCIL" }).where(eq(s.venueBookings.id, id));
    await expect(recordOfflinePayment(db, id, { amountPaise: r.booking.totalPaise + 100, method: "BANK", reference: "UTR1", paidOn: TODAY, note: "" }, ADMIN, NOW)).rejects.toThrow("more than what's due");
    await expect(recordOfflinePayment(db, id, { amountPaise: 1000, method: "BANK", reference: "", paidOn: TODAY, note: "" }, ADMIN, NOW)).rejects.toThrow("Enter the reference");
    const p = await recordOfflinePayment(db, id, { amountPaise: r.booking.totalPaise, method: "CHEQUE", reference: "CHQ 001122", paidOn: TODAY, note: "" }, ADMIN, NOW);
    expect(p.status).toBe("CONFIRMED");
    await completeBooking(db, id, ADMIN, NOW);
    expect(await refundSecurityDeposit(db, id, ADMIN, NOW, TODAY)).toBe(500000);
    await expect(refundSecurityDeposit(db, id, ADMIN, NOW, TODAY)).rejects.toThrow("already returned");
    const [ref] = await db.select().from(s.venueRefunds).where(eq(s.venueRefunds.bookingId, id));
    expect([ref.amountPaise, ref.reason, ref.method, ref.status]).toEqual([500000, "SECURITY", "OFFLINE", "PENDING"]);
  });
});
