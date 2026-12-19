import { describe, expect, it } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES, type Permission } from "@/lib/auth/permissions";
import { navFor } from "./nav";

const grantsOf = (permissions: Permission[]) => buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });

describe("the menu and the limited customer list (crm.customer_list, e.g. Skill Development)", () => {
  it("someone with only that permission sees Customer list, and not CRM, Customers or Quotations", () => {
    const menu = navFor(grantsOf(["crm.customer_list"]));
    expect(menu).toContain("/customer-list");
    for (const href of ["/crm", "/customers", "/quotations", "/orders", "/settings"]) expect(menu, href).not.toContain(href);
  });
  it("someone who can open CRM already has the Companies tab, so the extra menu entry is hidden", () => {
    expect(navFor(grantsOf(["crm.view", "crm.customer_list"]))).not.toContain("/customer-list");
    expect(navFor(grantsOf(["crm.view"]))).not.toContain("/customer-list");
  });
  it("no default role except Admin holds it (and Admin has the full CRM instead)", () => {
    const holders = DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes("crm.customer_list")).map((r) => r.name);
    expect(holders).toEqual(["Admin"]);
    const admin = DEFAULT_ROLES.find((r) => r.name === "Admin")!;
    expect(navFor(grantsOf([...admin.permissions] as Permission[]))).not.toContain("/customer-list");
  });
  it("is switched off with the CRM module (its permission belongs to the CRM module)", async () => {
    const { moduleOfPermission } = await import("@/lib/modules");
    expect(moduleOfPermission("crm.customer_list")).toBe("crm");
  });
});
