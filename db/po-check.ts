/**
 * The customer's PO against the enquiry's quotation (lib/crm/po-check.ts has the rule). A mismatch is kept on the enquiry as an open query, written
 * in History and told on the bell to the quotation person(s) and the head of department. It never blocks a step. Kept free of Next.js imports.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { poQueryText } from "@/lib/crm/po-check";
import { quotationPeople } from "./activity-writer";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { moduleIsOn } from "./module-switch";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { leadDepartments, leads, quotations } from "./schema";

const paise = (v: string) => Math.round(Number(v) * 100);

/** The query this PO raises, or null. Compared with the accepted quotations of the enquiry, else with those sent to the customer, newest first. */
export async function poQueryOf(tx: Tx, leadId: string, po: { number: string; amountPaise: number }): Promise<string | null> {
  if (!(await moduleIsOn(tx, "quotations"))) return null;
  const rows = await tx
    .select({ quoteNo: quotations.quoteNo, status: quotations.status, taxable: quotations.taxableValue, total: quotations.grandTotal })
    .from(quotations)
    .where(and(eq(quotations.leadId, leadId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt), inArray(quotations.status, ["ACCEPTED", "SENT"])))
    .orderBy(desc(quotations.quoteDate), desc(quotations.createdAt));
  const accepted = rows.filter((r) => r.status === "ACCEPTED");
  return poQueryText(po, (accepted.length ? accepted : rows).map((r) => ({ quoteNo: r.quoteNo, taxablePaise: paise(r.taxable), totalPaise: paise(r.total) })));
}

/** History and the bell, once the enquiry has kept the query. The person who recorded the PO is not told: the screen tells them. */
export async function tellPoQuery(tx: Tx, lead: { id: string; leadNo: string; companyName: string }, query: string, by: string | null): Promise<void> {
  await logLeadEvent(tx, lead.id, "PO_QUERY", `The PO does not match the quotation: ${query}`);
  const depts = (await tx.select({ code: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, lead.id))).map((d) => d.code);
  const people = [...(await quotationPeople(tx, depts)).keys()].filter((id) => id !== by);
  await sendNotices(
    tx,
    "crm",
    people.map((userId) => ({ userId, title: `PO does not match the quotation: ${lead.leadNo}`, body: `${lead.companyName}. ${query}`, link: `/crm/enquiries/${lead.id}`, key: `po-query:${lead.id}:${query}` })),
  );
}

/** Someone has sorted it out with the customer: the query is closed with what was agreed. It stays in History. */
export async function settlePoQuery(db: DB, leadId: string, note: string): Promise<void> {
  const why = (note ?? "").replace(/\s+/g, " ").trim();
  if (why.length < 5) throw new UserFacingError("Please write in a few words how it was settled.");
  if (why.length > 500) throw new UserFacingError("Please keep it to 500 characters or fewer.");
  await db.transaction(async (tx) => {
    const [l] = await tx.select({ query: leads.poQuery, settled: leads.poQuerySettledAt }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).for("update");
    if (!l) throw new UserFacingError("This enquiry could not be found.");
    if (!l.query || l.settled) throw new UserFacingError("There is no open PO query on this enquiry.");
    await tx.update(leads).set({ poQuerySettledAt: new Date(), poQueryNote: why }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PO_QUERY", `PO query settled: ${why}`);
  });
}
