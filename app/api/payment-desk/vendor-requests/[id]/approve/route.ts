/**
 * Approve a vendor request (Finance, `vendors.manage`): creates the vendor in the vendor master from the
 * (possibly corrected) details, links the waiting Payment Advice and records it in the audit log.
 * POST { companyName, address, gstin? } -> { ok, vendorId, companyName, address }
 * Answers { error } with 400 (bad details), 404 (not found, or another organisation's), 409 (already
 * approved / sent back / no longer linked / a vendor with this exact name exists).
 */
import type { NextRequest } from "next/server";
import { routeAllowPa } from "@/lib/payadv/context";
import { approveVendorRequestForPerson } from "@/lib/payadv/vendor-review/service";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";


export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa("vendors.manage");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const result = await approveVendorRequestForPerson(gate.ctx, id, await req.json().catch(() => null), clientIpFrom(req.headers.get("x-forwarded-for")));
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json(result);
}
