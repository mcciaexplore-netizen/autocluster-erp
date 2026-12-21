/** Stock: items under their minimum or out of stock, as of now. Stock belongs to no department, so a person limited to their own departments does not get this card. */
import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invItems } from "@/db/schema";
import type { DashboardCard } from "../types";

export const inventoryCard: DashboardCard = {
  key: "inventory",
  module: "inventory",
  title: "Stock",
  description: "Items in the store that are out of stock or at or under the minimum set for them.",
  needs: ["inventory.view"],
  byDepartment: false,
  usesRange: false,
  async load() {
    const [r] = await db
      .select({
        total: sql<number>`count(*)::int`,
        out: sql<number>`count(*) filter (where ${invItems.qtyOnHand} <= 0)::int`,
        low: sql<number>`count(*) filter (where ${invItems.qtyOnHand} > 0 and ${invItems.qtyOnHand} <= ${invItems.reorderLevel})::int`,
      })
      .from(invItems)
      .where(and(eq(invItems.isActive, true)));
    return {
      stats: [
        { label: "Out of stock", value: String(r.out), tone: r.out ? ("late" as const) : undefined, href: "/inventory/reorder" },
        { label: "At or under the minimum", value: String(r.low), tone: r.low ? ("warn" as const) : undefined, href: "/inventory/reorder" },
        { label: "Items in the store", value: String(r.total), href: "/inventory" },
      ],
      empty: r.total === 0 ? "No stock items yet." : undefined,
    };
  },
};
