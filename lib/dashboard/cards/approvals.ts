/**
 * Approvals: what is waiting for this person to decide, from the two systems ACDRI has: the approval table (My approvals) and the Approval
 * System (Settings > Approvals). Two numbers, never added together. Each is about the person themselves, so it is the same for every card filter.
 */
import "server-only";
import { db } from "@/db";
import { loadFlowFor } from "@/db/flow-writer";
import { can } from "@/lib/auth/can";
import { waitingCount } from "@/lib/approvals/request-queries";
import type { DashboardCard, Stat } from "../types";

export const approvalsCard: DashboardCard = {
  key: "approvals",
  module: "organisation",
  title: "Waiting for your decision",
  description: "Requests that wait for you to approve or reject, in the two approval systems. They are two separate lists.",
  needs: ["org.requests", "approvals.use"],
  byDepartment: true,
  usesRange: false,
  async load({ me }) {
    const stats: Stat[] = [];
    if (can(me, "org.requests")) {
      const rows = await loadFlowFor(db, me.id);
      const n = rows.filter((r) => r.mine).length;
      stats.push({ label: "Approval table: waiting for you", value: String(n), tone: n ? "warn" : undefined, note: "Spending, purchases, lab reports and the other requests of the approval table", href: "/my-approvals" });
    }
    if (can(me, "approvals.use")) {
      const n = await waitingCount(me.id);
      stats.push({ label: "Approval System: waiting for you", value: String(n), tone: n ? "warn" : undefined, note: "HR, spending and budget requests", href: "/approvals" });
    }
    return { stats };
  },
};
