/**
 * GET /api/public/v1/gst/{gstin}: company details for the website's forms (ERP customers first,
 * then details found before, then the GST lookup service). 20 lookups per visitor per 10 minutes.
 */
import { GSTIN_RE, lookupGstin } from "@/lib/gst-lookup";
import { fail, ok, publicApi } from "@/lib/public-api/server";

export const GET = publicApi({ endpoint: "GET /gst", limit: "gst" }, async ({ db, params, now }) => {
  const gstin = (params.gstin ?? "").trim().toUpperCase();
  if (!GSTIN_RE.test(gstin)) return fail(400, "Enter a valid 15-character GSTIN.");
  const r = await lookupGstin(db, gstin, now);
  if (r.found) return ok({ source: r.source, ...r.company });
  if (r.reason === "not-found") return fail(404, `No company was found for GSTIN ${gstin}.`);
  if (r.reason === "not-configured") return fail(503, "GST lookup isn't set up yet. Please type the company details.");
  return fail(502, "We couldn't check this GSTIN right now. Please type the company details.");
});
