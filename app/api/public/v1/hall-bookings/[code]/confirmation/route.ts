/** GET /api/public/v1/hall-bookings/{code}/confirmation: the visitor's booking confirmation PDF (once paid). */
import { fail, file, publicApi } from "@/lib/public-api/server";
import { publicConfirmationPdf } from "@/lib/venues/public-bookings";

export const GET = publicApi({ endpoint: "GET /hall-bookings/{code}/confirmation", limit: "read" }, async ({ db, params }) => {
  const r = await publicConfirmationPdf(db, (params.code ?? "").toUpperCase());
  return r.ok ? file(r.pdf, r.name) : fail(r.status, r.message);
});
