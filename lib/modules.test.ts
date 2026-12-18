import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { AUTOCLUSTER_GO_LIVE_ON, moduleOfPermission, moduleOfPublicPath, offFor, withoutOffModules } from "./modules";

describe("module switches", () => {
  it("every permission belongs to a module, except Settings, Users, Money and General ones", () => {
    const always = ALL_PERMISSIONS.filter((p) => moduleOfPermission(p) === null);
    expect(always.sort()).toEqual(["actions.on_behalf", "money.sale_prices", "money.stock_costs", "settings.edit", "users.manage"].sort());
  });
  it("switching a module off drops only its permissions", () => {
    const g = { "crm.view": true, "insights.crm": true, "insights.orders": true, "orders.view": true, "settings.edit": true } as const;
    expect(Object.keys(withoutOffModules(g, ["crm"])).sort()).toEqual(["insights.orders", "orders.view", "settings.edit"]);
    expect(withoutOffModules(g, [])).toBe(g);
  });
  it("AutoCluster go-live keeps Venues, CRM, Job openings, Meals, Payment Desk, Approvals and HR", () => {
    expect(offFor(AUTOCLUSTER_GO_LIVE_ON).sort()).toEqual(["attendance", "audio", "customers", "inventory", "orders", "planning", "quotations", "ratecard"]); // Attendance arrives off until it is switched on
  });
  it("public website calls map to their module", () => {
    expect(["/halls", "/hall-bookings/AB12/verify", "/booking-rules", "/openings", "/enquiries", "/gst/27ABC", "/ping"].map(moduleOfPublicPath)).toEqual(["venues", "venues", "venues", "openings", "crm", null, null]);
  });
});
