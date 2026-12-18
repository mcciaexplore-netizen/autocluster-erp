"use server";

import { and, asc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db } from "@/db";
import { paVendors } from "@/db/schema-payadv";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import { likeContains } from "@/lib/payadv/masters/paging";
import { VENDOR_REQUEST_MESSAGES as M, clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";
import { approveVendorRequestForPerson, reviewVendorForPerson, sendBackVendorRequestForPerson } from "@/lib/payadv/vendor-review/service";

/** What every vendor request action answers: the result, or the message to show as it is. */
export type VendorActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** Every action here needs "vendors.manage" in the person's own organisation, checked before anything else. */
async function run<T>(fallback: string, fn: (ctx: PaContext, ip: string | null) => Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<VendorActionResult<T>> {
  const g = await allowPa("vendors.manage");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const ip = clientIpFrom((await headers()).get("x-forwarded-for"));
    const r = await fn(g.ctx, ip);
    if (!r.ok) return { ok: false, message: r.error };
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data: r.data };
  } catch (e) {
    console.error("payadv vendor requests", e);
    return { ok: false, message: fallback };
  }
}

/** "Edit & Approve": creates the vendor from the (possibly corrected) details, links the Payment Advice. */
export async function approveVendorRequestAction(requestId: string, input: { companyName: string; address: string; gstin?: string }) {
  return run(M.approveFailed, async (ctx, ip) => {
    const r = await approveVendorRequestForPerson(ctx, requestId, input, ip);
    return r.ok ? { ok: true as const, data: { vendorId: r.vendorId, companyName: r.companyName, address: r.address } } : { ok: false as const, error: r.error };
  });
}

/** "Send Back": the linked Payment Advice goes back to the submitter with Finance's remarks and a fresh edit link. */
export async function sendBackVendorRequestAction(requestId: string, remarks: string) {
  return run(M.sendBackFailed, async (ctx, ip) => {
    const r = await sendBackVendorRequestForPerson(ctx, requestId, { adminRemarks: remarks }, ip);
    return r.ok ? { ok: true as const, data: { editTokenExpiresAt: r.editTokenExpiresAt.toISOString() } } : { ok: false as const, error: r.error };
  });
}

/** Historical Review: link a Payment Advice to an existing vendor ({ action: "link", vendorId }) or create the canonical vendor ({ action: "create", companyName, address? }). */
export async function reviewVendorAction(adviceId: string, input: { action: "link"; vendorId: string } | { action: "create"; companyName: string; address?: string }) {
  return run(M.reviewFailed, async (ctx, ip) => {
    const r = await reviewVendorForPerson(ctx, adviceId, input, ip);
    return r.ok ? { ok: true as const, data: { vendorId: r.vendorId, companyName: r.companyName, payeeAddress: r.payeeAddress, vendorCreated: r.vendorCreated } } : { ok: false as const, error: r.error };
  });
}

export interface VendorChoice {
  id: string;
  companyName: string;
  address: string | null;
}

/** The "Search canonical vendors" box of the Historical Review: active vendors of the person's own organisation whose name contains the text (2 characters or more, at most 10). */
export async function searchVendorsForReviewAction(query: string) {
  const g = await allowPa("vendors.manage");
  if (!g.ok) return { ok: false as const, message: g.message };
  const q = typeof query === "string" ? query.trim() : "";
  if (q.length < 2) return { ok: true as const, data: [] as VendorChoice[] };
  const rows = await db
    .select({ id: paVendors.id, companyName: paVendors.companyName, address: paVendors.address })
    .from(paVendors)
    .where(and(eq(paVendors.orgId, g.ctx.org.id), eq(paVendors.isActive, true), sql`${paVendors.companyName} ilike ${likeContains(q)}`))
    .orderBy(asc(paVendors.companyName))
    .limit(10);
  return { ok: true as const, data: rows as VendorChoice[] };
}
