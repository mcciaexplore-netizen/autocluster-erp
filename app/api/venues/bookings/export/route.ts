/** Venues > Bookings > Excel: the bookings matching the current filters. */
import { routeAllow } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { getVenueBookings } from "@/lib/venue-bookings-data";
import { exportBookingsWorkbook } from "@/lib/venues/excel";

export async function GET(request: Request) {
  const gate = await routeAllow("venues.view");
  if (gate.denied) return gate.denied;
  const p = new URL(request.url).searchParams;
  const data = await getVenueBookings({ hall: p.get("hall"), status: p.get("status"), q: p.get("q"), from: p.get("from"), to: p.get("to"), show: p.get("show"), pay: p.get("pay"), bkFrom: p.get("bkFrom"), bkTo: p.get("bkTo"), tab: p.get("tab"), order: p.get("order") });
  const today = todayInIndia();
  const filtered = Object.values(data.filters).some(Boolean);
  const note = `${data.bookings.length} bookings${filtered ? " (filtered)" : " (open ones, and those closed in the last 60 days)"}, downloaded ${today.split("-").reverse().join("/")}.`;
  const bytes = await exportBookingsWorkbook(data.bookings, note);
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Venue-bookings-${today}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
