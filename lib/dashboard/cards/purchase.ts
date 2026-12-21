/**
 * Purchase: requests and orders waiting for approval, and goods received in the dates. It follows Purchase's own scope (purchase.view): a
 * head of department sees their departments' requests and orders and those they made themselves; the Purchase team, Accounts, the AGM and
 * the MD see all. Counts only: no amount of any request or order is shown here.
 */
import "server-only";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { purGrns, purOrders, purRequests } from "@/db/schema-purchase";
import { requestScopeOf } from "@/lib/purchase/access";
import type { DashboardCard } from "../types";

export const purchaseCard: DashboardCard = {
  key: "purchase",
  module: "purchase",
  title: "Purchase",
  description: "Purchase requests and orders waiting for approval, urgent requests, and goods received.",
  needs: ["purchase.view"],
  byDepartment: true,
  usesRange: true,
  async load({ me, range, depts }) {
    const scope = requestScopeOf(me);
    if (!scope) return { empty: "You may not see Purchase." };
    // The same rules as Purchase's own lists: the team and anyone with only the view right see all; a head of department sees their departments' and their own.
    const limited = (deptCol: Parameters<typeof inArray>[0], ownCol: Parameters<typeof eq>[0]): SQL | undefined => {
      if (scope.all) return undefined;
      return scope.depts.length ? or(inArray(deptCol, scope.depts), eq(ownCol, scope.userId)) : eq(ownCol, scope.userId);
    };
    const reqScope = limited(purRequests.deptCode, purRequests.requestedBy);
    const ordScope = limited(purOrders.deptCode, purOrders.createdBy);
    const grnScope = limited(purGrns.deptCode, purGrns.receivedBy);
    // A person limited to their own departments on the dashboard is also limited to those departments here.
    const reqDept = depts ? inArray(purRequests.deptCode, depts.length ? depts : ["-"]) : undefined;
    const ordDept = depts ? inArray(purOrders.deptCode, depts.length ? depts : ["-"]) : undefined;
    const grnDept = depts ? inArray(purGrns.deptCode, depts.length ? depts : ["-"]) : undefined;

    const [reqs] = await db
      .select({
        asked: sql<number>`count(*) filter (where ${purRequests.status} = 'ASKED')::int`,
        urgent: sql<number>`count(*) filter (where ${purRequests.status} = 'ASKED' and ${purRequests.urgency} = 'URGENT')::int`,
        approved: sql<number>`count(*) filter (where ${purRequests.status} = 'APPROVED')::int`,
      })
      .from(purRequests)
      .where(and(reqScope, reqDept));
    const [ords] = await db
      .select({
        asked: sql<number>`count(*) filter (where ${purOrders.status} = 'ASKED')::int`,
        open: sql<number>`count(*) filter (where ${purOrders.status} = 'APPROVED')::int`,
      })
      .from(purOrders)
      .where(and(ordScope, ordDept));
    const [grns] = await db
      .select({
        received: sql<number>`count(*) filter (where ${purGrns.status} = 'ACCEPTED' and ${purGrns.receivedOn} between ${range.from}::date and ${range.to}::date)::int`,
        waiting: sql<number>`count(*) filter (where ${purGrns.status} in ('ASKED', 'REVERSAL_ASKED'))::int`,
      })
      .from(purGrns)
      .where(and(grnScope, grnDept));

    const waiting = reqs.asked + ords.asked + grns.waiting;
    return {
      stats: [
        { label: "Requests waiting for approval", value: String(reqs.asked), tone: reqs.asked ? ("warn" as const) : undefined, note: reqs.urgent ? `${reqs.urgent} urgent` : undefined, href: "/purchase/requests" },
        { label: "Orders waiting for approval", value: String(ords.asked), tone: ords.asked ? ("warn" as const) : undefined, href: "/purchase/orders" },
        { label: "Approved requests, no order yet", value: String(reqs.approved), href: "/purchase/requests" },
        { label: "Approved orders, goods not closed", value: String(ords.open), href: "/purchase/orders" },
        { label: "Goods received in these dates", value: String(grns.received), href: "/purchase/grn" },
        { label: "Receipts waiting for approval", value: String(grns.waiting), tone: grns.waiting ? ("warn" as const) : undefined, href: "/purchase/grn" },
      ],
      empty: waiting === 0 && reqs.approved === 0 && ords.open === 0 && grns.received === 0 ? "No purchases yet." : undefined,
      notes: scope.all && !depts ? undefined : ["You see the requests, orders and receipts of your own departments and the ones you made."],
    };
  },
};
