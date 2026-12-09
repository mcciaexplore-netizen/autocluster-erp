/** A venue booking's confirmation (?doc=confirmation) or payment receipt (?doc=receipt) as a PDF. */
import { db } from "@/db";
import { routeAllow } from "@/lib/auth/guard";
import { bookingPdf, pdfResponse } from "@/lib/venues/booking-pdf";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllow("venues.view");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const doc = new URL(request.url).searchParams.get("doc") === "receipt" ? "receipt" : "confirmation";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("This booking link doesn't look right.", { status: 400 });
  const r = await bookingPdf(db, id, doc);
  return r.ok ? pdfResponse(r.pdf, r.name) : new Response(r.message, { status: r.status });
}
