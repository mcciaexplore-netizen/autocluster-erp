/** Purchase and Store are one department at ACDRI (Pratik, 2026-12-22): Store sees the Purchase amounts, and none of the customer billing. */
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { TEAM_PERMISSIONS } from "./access";

const store = DEFAULT_ROLES.find((r) => r.name === "Level 8: Store")!;

describe("Level 8: Store", () => {
  it("is part of the Purchase team, so the Purchase amounts show to it", () => {
    expect(store.permissions.some((p) => (TEAM_PERMISSIONS as string[]).includes(p))).toBe(true);
    expect(store.permissions).toEqual(expect.arrayContaining(["purchase.view", "purchase.grn"]));
  });

  it("holds no customer billing right: no invoices, notes, e-invoice, payments received or billing on a sales order", () => {
    const billing = store.permissions.filter((p) => p.startsWith("invoicing.") || ["orders.billing", "orders.payments", "orders.cancel"].includes(p));
    expect(billing).toEqual([]);
  });
});
