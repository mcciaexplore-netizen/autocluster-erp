/**
 * Which enquiries have the WHOLE job with a vendor (every part ticked on the approved feasibility form). Their project leaves the lab's own
 * steps out. An enquiry outsourced before parts were kept has no parts, so nothing is hidden there. Kept free of Next.js imports.
 */
import { and, eq, inArray } from "drizzle-orm";
import { feasibilityAnswer } from "@/lib/lab/feasibility-reason";
import type { DB, Tx } from "./client";
import { labFeasibility, labFeasibilityRows } from "./schema";

export async function wholeVendorLeads(db: DB | Tx, leadIds: readonly string[]): Promise<Set<string>> {
  if (!leadIds.length) return new Set();
  const rows = await db
    .select({ leadId: labFeasibility.leadId, text: labFeasibilityRows.scopeOfWork, withVendor: labFeasibilityRows.withVendor, decision: labFeasibility.decision })
    .from(labFeasibilityRows)
    .innerJoin(labFeasibility, eq(labFeasibility.id, labFeasibilityRows.formId))
    .where(and(inArray(labFeasibility.leadId, [...new Set(leadIds)]), eq(labFeasibility.status, "APPROVED")));
  const all = new Map<string, boolean>();
  for (const r of rows) if (r.leadId && r.text.trim() && feasibilityAnswer(r.decision) === "VENDOR") all.set(r.leadId, (all.get(r.leadId) ?? true) && r.withVendor);
  return new Set([...all].filter(([, whole]) => whole).map(([id]) => id));
}
