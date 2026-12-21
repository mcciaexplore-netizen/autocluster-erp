/**
 * Quotations: how many were sent, accepted and rejected in the dates, how many are waiting for an answer, and the conversion. The values are
 * shown only to people who may see sale prices (money.sale_prices); the figure is before GST. A person limited to their own departments
 * sees the quotations of those departments (a quotation with no department is not theirs).
 */
import "server-only";
import { and, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { quotations } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { formatINRShort, toPaise } from "@/lib/pricing";
import type { DashboardCard } from "../types";

export const quotationsCard: DashboardCard = {
  key: "quotations",
  module: "quotations",
  title: "Quotations",
  description: "Quotations sent in the dates, how many were accepted, and how many are still waiting for the customer.",
  needs: ["quotes.view"],
  byDepartment: true,
  usesRange: true,
  async load({ me, range, depts }) {
    const inRange = sql`${quotations.quoteDate} between ${range.from}::date and ${range.to}::date`;
    const live = and(isNull(quotations.deletedAt), isNull(quotations.cancelledAt), depts ? sql`${quotations.deptCode} = any(${sql.param(depts.length ? depts : ["-"])}::text[])` : undefined);
    const [r] = await db
      .select({
        sent: sql<number>`count(*) filter (where ${inRange} and ${quotations.status} in ('SENT', 'ACCEPTED', 'REJECTED'))::int`,
        accepted: sql<number>`count(*) filter (where ${inRange} and ${quotations.status} = 'ACCEPTED')::int`,
        rejected: sql<number>`count(*) filter (where ${inRange} and ${quotations.status} = 'REJECTED')::int`,
        waiting: sql<number>`count(*) filter (where ${quotations.status} = 'SENT')::int`,
        drafts: sql<number>`count(*) filter (where ${quotations.status} = 'DRAFT')::int`,
        sentValue: sql<string>`coalesce(sum(${quotations.taxableValue}) filter (where ${inRange} and ${quotations.status} in ('SENT', 'ACCEPTED', 'REJECTED')), 0)`,
        acceptedValue: sql<string>`coalesce(sum(${quotations.taxableValue}) filter (where ${inRange} and ${quotations.status} = 'ACCEPTED'), 0)`,
      })
      .from(quotations)
      .where(live);
    const showMoney = can(me, "money.sale_prices");
    const pct = r.sent ? Math.round((r.accepted / r.sent) * 100) : null;
    return {
      stats: [
        { label: "Sent in these dates", value: String(r.sent), href: "/quotations" },
        { label: "Accepted", value: String(r.accepted), tone: r.accepted ? ("good" as const) : undefined, href: "/quotations" },
        { label: "Rejected", value: String(r.rejected), href: "/quotations" },
        { label: "Conversion", value: pct === null ? "No quotations sent" : `${pct}%`, note: r.sent ? `${r.accepted} accepted of ${r.sent} sent` : undefined },
        { label: "Waiting for the customer, as of now", value: String(r.waiting), tone: r.waiting ? ("warn" as const) : undefined, href: "/quotations" },
        { label: "Drafts, as of now", value: String(r.drafts), href: "/quotations" },
        ...(showMoney
          ? [
              { label: "Value sent (before GST)", value: formatINRShort(toPaise(r.sentValue)) },
              { label: "Value accepted (before GST)", value: formatINRShort(toPaise(r.acceptedValue)), tone: toPaise(r.acceptedValue) ? ("good" as const) : undefined },
            ]
          : []),
      ],
      notes: [...(showMoney ? [] : ["Values are not shown to you."]), ...(depts ? ["You see the quotations of your own departments."] : [])],
    };
  },
};
