import { describe, expect, it } from "vitest";
import { buildGrants, can, type Grants } from "./can";
import { ALL_PERMISSIONS, DEFAULT_ROLES, isScoped, type Permission } from "./permissions";

const role = (name: string) => {
  const r = DEFAULT_ROLES.find((x) => x.name === name)!;
  return { scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] };
};
const who = (roles: string[], depts: string[] | "all"): { grants: Grants } => ({
  grants: buildGrants(roles.map(role), depts === "all" ? { allDepartments: true, departments: [] } : { allDepartments: false, departments: depts }),
});

describe("can()", () => {
  it("an RPT operator can run RPT jobs but not PPF jobs, and still views Planning everywhere", () => {
    const rohan = who(["Operator"], ["RPT"]);
    expect(can(rohan, "planning.operate", { dept: "RPT" })).toBe(true);
    expect(can(rohan, "planning.operate", { dept: "PPF" })).toBe(false);
    expect(can(rohan, "planning.operate", { dept: null })).toBe(false);
    expect(can(rohan, "planning.view")).toBe(true);
    expect(can(rohan, "inventory.use_own_jobs", { dept: ["PPF", "RPT"] })).toBe(true); // an item in several departments
    expect(can(rohan, "inventory.use_own_jobs", { dept: ["PPF"] })).toBe(false);
    expect(can(rohan, "orders.view")).toBe(false);
    expect(can(rohan, "money.sale_prices")).toBe(false);
  });

  it("roles add up; a role without the department limit gives the permission everywhere", () => {
    const meera = who(["Planner", "Store"], ["RPT", "PPF", "MET"]);
    expect(can(meera, "planning.book", { dept: "ENV" })).toBe(false); // Planner: own departments only
    expect(can(meera, "planning.book", { dept: "PPF" })).toBe(true);
    expect(can(meera, "inventory.use", { dept: "ENV" })).toBe(true); // Store: everywhere
    expect(can(meera, "money.stock_costs")).toBe(true);
    expect(can(meera, "money.sale_prices")).toBe(false);
  });

  it("'All departments' lifts the limit", () => {
    expect(can(who(["Operator"], "all"), "planning.operate", { dept: "ENV" })).toBe(true);
  });

  it("nobody signed in can do nothing; unknown permissions in a role are ignored", () => {
    expect(can(null, "crm.view")).toBe(false);
    const g = buildGrants([{ scopeOwnDepartments: false, permissions: ["crm.view", "not.a.permission"] }], { allDepartments: true, departments: [] });
    expect(Object.keys(g)).toEqual(["crm.view"]);
  });
});

describe("default roles (section 3.1)", () => {
  const has = (r: string, p: Permission) => can(who([r], "all"), p);
  // ACDRI's 13 authority levels (Foundation) are roles too. They are named here so each list below says what it means.
  const levelRole = (n: number) => DEFAULT_ROLES.find((r) => r.authorityLevel === n)!.name;
  const LEVELS = Array.from({ length: 13 }, (_, i) => levelRole(i + 1));
  const levelsWithout = (...nos: number[]) => LEVELS.filter((_, i) => !nos.includes(i + 1));
  it("money: sale prices and stock costs", () => {
    const sale = DEFAULT_ROLES.filter((r) => has(r.name, "money.sale_prices")).map((r) => r.name);
    const stock = DEFAULT_ROLES.filter((r) => has(r.name, "money.stock_costs")).map((r) => r.name);
    // All 13 authority levels see prices and costs (ACDRI: yes for every level).
    expect(sale.sort()).toEqual([...["Accounts", "Admin", "Manager", "Sales", "Viewer"], ...LEVELS].sort());
    expect(stock.sort()).toEqual([...["Accounts", "Admin", "Manager", "Store", "Viewer"], ...LEVELS].sort());
  });
  it("only Admin manages users, roles and settings", () => {
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "users.manage") || has(r.name, "settings.edit")).map((r) => r.name)).toEqual(["Admin"]);
  });
  it("Sales edits CRM but not stages; Accounts records payments; Store sees no quotations", () => {
    expect(has("Sales", "crm.edit") && !has("Sales", "crm.stages")).toBe(true);
    expect(has("Accounts", "orders.payments") && !has("Accounts", "ratecard.rates")).toBe(true);
    expect(has("Store", "quotes.view")).toBe(false);
    expect(has("Sales", "inventory.view")).toBe(false);
    expect(has("Viewer", "crm.edit") || has("Viewer", "orders.po") || has("Viewer", "inventory.receive")).toBe(false);
  });
  it("only Planner, Operator and HOD (and levels 4, 5 and 6) are limited to their own departments; the only scoped viewing is enquiries, invoices, maintenance, Admin and Skill Development (a head of department sees their own departments' invoices; Admin and Skill Development open only for their own department)", () => {
    expect(DEFAULT_ROLES.filter((r) => r.scopeOwnDepartments).map((r) => r.name)).toEqual(["Planner", "Operator", "HOD", levelRole(4), levelRole(5), levelRole(6)]);
    expect(ALL_PERMISSIONS.filter(isScoped).filter((p) => p.endsWith(".view"))).toEqual(["crm.view", "invoicing.view", "maintenance.view", "admin.view", "training.view", "incubation.view"]);
    // Planner, Operator and level 6 have no CRM, so the enquiry limit only reaches HODs (and levels 4 and 5).
    expect(DEFAULT_ROLES.filter((r) => r.scopeOwnDepartments && r.permissions.some((p) => p.startsWith("crm."))).map((r) => r.name)).toEqual(["HOD", levelRole(4), levelRole(5)]);
  });
  it("only Admin may delete enquiries by default (crm.delete, issue #24); every role that edits enquiries keeps what it had", () => {
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "crm.delete")).map((r) => r.name)).toEqual(["Admin"]);
    expect(has("Manager", "crm.edit") && has("Sales", "crm.edit") && has("HOD", "crm.edit")).toBe(true);
  });
  it("website roles: routing is changed only by Admin and Manager; HOD works enquiries", () => {
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "crm.routing.edit")).map((r) => r.name)).toEqual(["Admin", "Manager"]);
    expect(has("Marketing", "crm.routing.view") && has("Marketing", "crm.edit")).toBe(true);
    expect(has("HOD", "crm.edit") && !has("HOD", "crm.routing.view")).toBe(true);
  });
  it("venues: the Venue manager sets up halls and dates; only Admin and Manager change the booking rules", () => {
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "venues.availability")).map((r) => r.name)).toEqual(["Admin", "Manager", "Venue manager", levelRole(10)]);
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "venues.settings")).map((r) => r.name)).toEqual(["Admin", "Manager"]);
    expect(DEFAULT_ROLES.filter((r) => !has(r.name, "venues.view")).map((r) => r.name)).toEqual(["Planner", "Operator", "Store", "HOD", "Training coordinator", "HR", ...levelsWithout(10, 11, 12, 13)]);
    // Bookings: the venue team books and approves; Accounts records the money; nobody does both.
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "venues.bookings.approve")).map((r) => r.name)).toEqual(["Admin", "Manager", "Venue manager", levelRole(10)]);
    expect(DEFAULT_ROLES.filter((r) => has(r.name, "venues.payments.record")).map((r) => r.name)).toEqual(["Accounts", levelRole(11)]);
  });
});
