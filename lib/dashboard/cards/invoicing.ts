/**
 * Invoicing: what was invoiced and received in the dates, what is owed now and how old it is, and cancellations waiting. Amounts are before
 * GST for "invoiced" and what was paid for "received". It follows Invoicing's own department rule (invoicing.view limited to the person's
 * own departments for a head of department or assistant manager).
 */
import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { listDues } from "@/db/invoicing-pay-writer";
import { invoiceDocs, payments } from "@/db/schema";
import { AGE_BUCKETS, ageing } from "@/lib/invoicing/dues";
import { seesDept, viewDepts, deptsForSql } from "@/lib/invoicing/scope";
import { formatINRShort, toPaise } from "@/lib/pricing";
import type { DashboardCard } from "../types";

export const invoicingCard: DashboardCard = {
  key: "invoicing",
  module: "invoicing",
  title: "Invoicing and money owed",
  description: "What was invoiced and received in the dates, and what customers still owe, by how late it is.",
  needs: ["invoicing.view"],
  byDepartment: true,
  usesRange: true,
  async load({ me, range, today }) {
    const depts = viewDepts(me);
    const docDept = depts ? sql`${invoiceDocs.deptCode} = any(${sql.param(deptsForSql(depts))}::text[])` : undefined;
    const raised = and(eq(invoiceDocs.status, "RAISED"), docDept);

    const [inv] = await db
      .select({
        net: sql<string>`coalesce(sum(case ${invoiceDocs.kind} when 'TAX' then ${invoiceDocs.taxableTotal} when 'DEBIT' then ${invoiceDocs.taxableTotal} when 'CREDIT' then -${invoiceDocs.taxableTotal} else 0 end) filter (where ${invoiceDocs.docDate} between ${range.from}::date and ${range.to}::date), 0)`,
        count: sql<number>`count(*) filter (where ${invoiceDocs.kind} = 'TAX' and ${invoiceDocs.docDate} between ${range.from}::date and ${range.to}::date)::int`,
        cancelAsked: sql<number>`count(*) filter (where ${invoiceDocs.cancelRequestId} is not null)::int`,
      })
      .from(invoiceDocs)
      .where(raised);

    const [rec] = await db
      .select({ cash: sql<string>`coalesce(sum(${payments.amount}), 0)` })
      .from(payments)
      .innerJoin(invoiceDocs, eq(invoiceDocs.invoiceId, payments.invoiceId))
      .where(and(eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), docDept, sql`${payments.paidOn} between ${range.from}::date and ${range.to}::date`));

    const owed = ageing((await listDues(db)).filter((r) => seesDept(depts, r.deptCode)), today);
    const late = owed.totals.D0_30 + owed.totals.D31_60 + owed.totals.D61_90 + owed.totals.OVER_90;
    const empty = !inv.count && !toPaise(rec.cash) && !owed.totalPaise;
    return {
      stats: [
        { label: "Invoiced in these dates (before GST)", value: formatINRShort(toPaise(inv.net)), note: `${inv.count} tax ${inv.count === 1 ? "invoice" : "invoices"}, credit notes taken off`, href: "/invoicing/invoices" },
        { label: "Received in these dates", value: formatINRShort(toPaise(rec.cash)), tone: toPaise(rec.cash) ? ("good" as const) : undefined, note: "Money received, not counting TDS", href: "/invoicing/dues" },
        { label: "Owed to ACDRI now", value: formatINRShort(owed.totalPaise), href: "/invoicing/dues" },
        { label: "Of that, past its due date", value: formatINRShort(late), tone: late ? ("late" as const) : undefined, href: "/invoicing/dues" },
        { label: "Cancellations waiting for approval", value: String(inv.cancelAsked), tone: inv.cancelAsked ? ("warn" as const) : undefined, href: "/invoicing/invoices" },
      ],
      breakdown: { title: "Owed now, by how late", unit: "owed", fmt: "rupees", chart: "bars", rows: AGE_BUCKETS.map((b) => ({ label: b.label, value: owed.totals[b.key] / 100, href: "/invoicing/dues", tone: b.key === "OVER_90" ? ("late" as const) : b.key === "NOT_DUE" ? undefined : ("warn" as const) })) },
      empty: empty ? "No invoices yet." : undefined,
      notes: depts ? ["You see the invoices of your own departments."] : undefined,
    };
  },
};
