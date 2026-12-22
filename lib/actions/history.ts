"use server";

/**
 * The History pop-up: everything the Activity log holds about one record. Who may see it depends on the kind of record
 * (lib/history.ts HISTORY_KINDS): the same permission that lets them see the record. Unknown kinds show nothing.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoiceDocs, salesOrders } from "@/db/schema";
import { purGrns, purOrders, purPcs, purRequests } from "@/db/schema-purchase";
import { getCurrentUser } from "@/lib/auth/current-user";
import { allow, CHANGE_PASSWORD_FIRST, signedInUser } from "@/lib/auth/guard";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { UserFacingError } from "@/db/quote-writer";
import { HISTORY_KINDS, isHistoryKind, type HistoryEntry } from "@/lib/history";
import { seesDept, viewDepts } from "@/lib/invoicing/scope";
import { mayViewRequest, requestScopeOf } from "@/lib/purchase/access";

const MAX_ENTRIES = 100;

export async function historyAction(entityType: string, entityId: string): Promise<{ ok: true; label: string; entries: HistoryEntry[]; more: boolean } | { ok: false; message: string }> {
  // Someone still on a temporary password gets the same answer as from every other action, whatever they send (issue #37).
  if ((await getCurrentUser())?.mustChangePassword) return { ok: false, message: CHANGE_PASSWORD_FIRST };
  if (typeof entityType !== "string" || typeof entityId !== "string" || !isHistoryKind(entityType) || !entityId || entityId.length > 120) {
    return { ok: false, message: "There is no history to show for this." };
  }
  const kind = HISTORY_KINDS[entityType];
  const g = await allow(kind.perms);
  if (!g.ok) return g;
  // Enquiries: only the ones in the person's own departments (or assigned to them), as on the board.
  if (entityType === "lead") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    try {
      await assertLeadsInScope(leadScopeOf(me), [entityId]);
    } catch (e) {
      if (e instanceof UserFacingError) return { ok: false, message: e.message };
      return { ok: false, message: "There is no history to show for this." };
    }
  }
  // Purchase requests: only the ones this person may see (their own departments' and their own, unless they are part of the Purchase team).
  if (entityType === "pur_request") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    const [req] = await db.select({ deptCode: purRequests.deptCode, requestedBy: purRequests.requestedBy }).from(purRequests).where(eq(purRequests.id, entityId));
    if (!req || !mayViewRequest(requestScopeOf(me), req)) return { ok: false, message: "There is no history to show for this." };
  }
  // Sales orders and invoices: only the ones of the departments the person sees (a head of department: their own).
  if (entityType === "sales_order" || entityType === "invoice_doc") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    const [rec] = entityType === "sales_order" ? await db.select({ dept: salesOrders.deptCode }).from(salesOrders).where(eq(salesOrders.id, entityId)) : await db.select({ dept: invoiceDocs.deptCode }).from(invoiceDocs).where(eq(invoiceDocs.id, entityId));
    if (!rec || !seesDept(viewDepts(me), rec.dept)) return { ok: false, message: "There is no history to show for this." };
  }
  // A PCS follows its request.
  if (entityType === "pur_pcs") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    const [req] = await db.select({ deptCode: purRequests.deptCode, requestedBy: purRequests.requestedBy }).from(purPcs).innerJoin(purRequests, eq(purRequests.id, purPcs.requestId)).where(eq(purPcs.id, entityId));
    if (!req || !mayViewRequest(requestScopeOf(me), req)) return { ok: false, message: "There is no history to show for this." };
  }
  // A purchase order follows its department, like the request it was made from.
  if (entityType === "pur_order") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    const [po] = await db.select({ deptCode: purOrders.deptCode, requestedBy: purOrders.createdBy }).from(purOrders).where(eq(purOrders.id, entityId));
    if (!po || !mayViewRequest(requestScopeOf(me), po)) return { ok: false, message: "There is no history to show for this." };
  }
  // A goods receipt follows its department, like the order it is against.
  if (entityType === "pur_grn") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    const [g] = await db.select({ deptCode: purGrns.deptCode, requestedBy: purGrns.receivedBy }).from(purGrns).where(eq(purGrns.id, entityId));
    if (!g || !mayViewRequest(requestScopeOf(me), g)) return { ok: false, message: "There is no history to show for this." };
  }
  const r = await db.execute<{ id: number; at: string; who: string | null; action: string; summary: string }>(sql`
    select a.id, a.created_at::text as at, u.full_name as who, a.action, a.summary
    from activity_log a
    left join app_users u on u.id = a.user_id
    where a.entity_type = ${entityType} and a.entity_id = ${entityId}
    order by a.created_at desc, a.id desc
    limit ${MAX_ENTRIES + 1}`);
  const entries: HistoryEntry[] = r.rows.slice(0, MAX_ENTRIES).map((x) => ({ id: x.id, at: new Date(x.at).toISOString(), who: x.who ?? "System", action: x.action, summary: x.summary }));
  return { ok: true, label: kind.label, entries, more: r.rows.length > MAX_ENTRIES };
}
