/**
 * A venue booking's confirmation or payment receipt as a PDF. Staff download it from the booking
 * panel; visitors download the confirmation from the website's "manage booking" page.
 */
import { renderToBuffer } from "@react-pdf/renderer";
import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { settings, venueBookings, venueHalls, venuePayments } from "@/db/schema";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { VenueBookingPdf } from "@/lib/pdf/venue-booking-pdf";
import { todayInIndia } from "@/lib/tickets";

const HOW: Record<string, string> = { ONLINE: "Online", BANK: "Bank transfer", UPI: "UPI", CHEQUE: "Cheque", CASH: "Cash" };

/** The confirmation exists once the booking is paid (an advance or in full). */
export const CONFIRMATION_STATUSES = ["ADVANCE_PAID", "CONFIRMED", "COMPLETED"];
export const hasConfirmation = (status: string) => CONFIRMATION_STATUSES.includes(status);

export type BookingDoc = "confirmation" | "receipt";
export type BookingPdf = { ok: true; pdf: Uint8Array; name: string } | { ok: false; status: number; message: string };

export async function bookingPdf(db: DB, bookingId: string, doc: BookingDoc): Promise<BookingPdf> {
  const [row] = await db.select({ b: venueBookings, hall: venueHalls.name }).from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.id, bookingId));
  if (!row) return { ok: false, status: 404, message: "This booking could not be found." };
  const b = row.b;
  if (doc === "confirmation" && !hasConfirmation(b.status)) return { ok: false, status: 409, message: "The confirmation is ready once the booking is paid (advance or in full)." };
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const paid = await db.select().from(venuePayments).where(and(eq(venuePayments.bookingId, bookingId), eq(venuePayments.status, "PAID"))).orderBy(asc(venuePayments.paidAt));
  if (doc === "receipt" && !paid.length) return { ok: false, status: 409, message: "No payments have been received on this booking yet." };
  const rendered = await renderToBuffer(
    <VenueBookingPdf
      data={{
        doc,
        today: todayInIndia(),
        terms: s.venueTerms,
        org: { name: s.orgName, address: s.orgAddress, gstin: s.orgGstin, phone: s.orgPhone, email: s.orgEmail },
        b: {
          bookingNo: b.bookingNo,
          status: b.status,
          hallName: row.hall,
          eventStart: b.eventStart,
          eventEnd: b.eventEnd,
          blockedStart: b.blockedStart,
          blockedEnd: b.blockedEnd,
          startTime: b.startTime,
          endTime: b.endTime,
          eventName: b.eventName,
          guests: b.guests,
          layout: b.layout,
          needs: b.needs,
          companyName: b.companyName,
          gstin: b.gstin,
          address: [b.companyAddress, b.companyState, b.pincode].filter(Boolean).join(", ") || null,
          contactName: b.contactName,
          phone: b.phone,
          email: b.email,
          priceLines: b.priceLines,
          subtotalPaise: b.subtotalPaise,
          gstPct: Number(b.gstPct),
          gstPaise: b.gstPaise,
          securityDepositPaise: b.securityDepositPaise,
          totalPaise: b.totalPaise,
          paidPaise: b.amountPaidPaise,
        },
        payments: paid.map((p) => ({ date: todayInIndia(p.paidAt ?? p.createdAt), how: HOW[p.method] ?? p.method, reference: p.razorpayPaymentId ?? p.reference, amountPaise: p.amountPaise })),
      }}
    />,
  );
  const title = doc === "receipt" ? "Receipt" : "Confirmation";
  const pdf = await stampPageNumbers(new Uint8Array(rendered), `${title} ${b.bookingNo}`);
  return { ok: true, pdf, name: `${title}-${b.bookingNo.replace(/[^A-Za-z0-9]+/g, "-")}.pdf` };
}

/** The same file as an HTTP download. */
export function pdfResponse(pdf: Uint8Array, name: string): Response {
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
