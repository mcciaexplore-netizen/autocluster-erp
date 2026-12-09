/**
 * Historical Review (Finance, `vendors.manage`): resolve a Payment Advice whose typed vendor name did not
 * match the vendor master. `[id]` is the Payment Advice (a request of the person's own organisation that
 * they may see).
 * POST (or PATCH) { action: "link", vendorId } or { action: "create", companyName, address? }
 * -> { ok, vendorId, companyName, payeeAddress, vendorCreated }
 * Answers { error } with 400 (bad action), 404 (not found, not visible, or no such active vendor in the
 * organisation), 409 (not a regular Payment Advice / already linked / a vendor with this name exists).
 */
import type { NextRequest } from "next/server";
import { routeAllowPa } from "@/lib/payadv/context";
import { reviewVendorForPerson } from "@/lib/payadv/vendor-review/service";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";


async function resolve(req: NextRequest, params: Promise<{ id: string }>) {
  const gate = await routeAllowPa("vendors.manage");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const result = await reviewVendorForPerson(gate.ctx, id, await req.json().catch(() => null), clientIpFrom(req.headers.get("x-forwarded-for")));
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json(result);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return resolve(req, params);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return resolve(req, params);
}
