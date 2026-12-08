/** A venue booking's confirmation (?doc=confirmation) or payment receipt (?doc=receipt) as a PDF. */
import { renderToBuffer } from "@react-pdf/renderer";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { settings, venueBookings, venueHalls, venuePayments } from "@/db/schema";
import { routeAllow } from "@/lib/auth/guard";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { VenueBookingPdf } from "@/lib/pdf/venue-booking-pdf";
import { todayInIndia } from "@/lib/tickets";

const HOW: Record<string, string> = { ONLINE: "Online", BANK: "Bank transfer", UPI: "UPI", CHEQUE: "Cheque", CASH: "Cash" };
const DOCUMENT_STATUSES = ["ADVANCE_PAID", "CONFIRMED", "COMPLETED"];

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllow("venues.view");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const doc = new URL(request.url).searchParams.get("doc") === "receipt" ? "receipt" : "confirmation";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("This booking link doesn't look right.", { status: 400 });
  const [row] = await db.select({ b: venueBookings, hall: venueHalls.name }).from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.id, id));
  if (!row) return new Response("This booking could not be found.", { status: 404 });
  const b = row.b;
  if (doc === "confirmation" && !DOCUMENT_STATUSES.includes(b.status)) return new Response("The confirmation is ready once the booking is paid (advance or in full).", { status: 409 });
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const paid = await db.select().from(venuePayments).where(and(eq(venuePayments.bookingId, id), eq(venuePayments.status, "PAID"))).orderBy(asc(venuePayments.paidAt));
  if (doc === "receipt" && !paid.length) return new Response("No payments have been received on this booking yet.", { status: 409 });
  const today = todayInIndia();
  const rendered = await renderToBuffer(
    <VenueBookingPdf
      data={{
        doc,
        today,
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
  const name = `${doc === "receipt" ? "Receipt" : "Confirmation"}-${b.bookingNo.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
  const pdf = await stampPageNumbers(new Uint8Array(rendered), `${doc === "receipt" ? "Receipt" : "Confirmation"} ${b.bookingNo}`);
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
