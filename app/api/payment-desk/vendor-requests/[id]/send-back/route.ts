/**
 * Send a vendor request back (Finance, `vendors.manage`): the linked Payment Advice goes back to its
 * submitter with Finance's remarks and a fresh one-time edit link, and the vendor request is marked sent
 * back, in one transaction. The submitter is e-mailed after it commits.
 * POST { adminRemarks } -> { editToken }
 * Answers { error } with 400 (no remarks), 404 (not found, or another organisation's), 409 (already
 * approved / sent back / no longer linked / the advice is approved, rejected or already paid).
 */
import type { NextRequest } from "next/server";
import { routeAllowPa } from "@/lib/payadv/context";
import { sendBackVendorRequestForPerson } from "@/lib/payadv/vendor-review/service";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";


export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa("vendors.manage");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const result = await sendBackVendorRequestForPerson(gate.ctx, id, await req.json().catch(() => null), clientIpFrom(req.headers.get("x-forwarded-for")));
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ editToken: result.editToken });
}
