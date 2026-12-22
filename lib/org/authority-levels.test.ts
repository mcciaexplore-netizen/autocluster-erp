import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, DEFAULT_ROLES, SPLIT_PAIR } from "@/lib/auth/permissions";
import { AUTHORITY_LEVELS, isLevelNo, levelName, levelOfRoleName } from "./authority-levels";

const levelRoles = DEFAULT_ROLES.filter((r) => r.authorityLevel != null);

describe("ACDRI's 13 authority levels", () => {
  it("are 13, numbered 1 to 13, each with its own name", () => {
    expect(AUTHORITY_LEVELS.map((l) => l.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(new Set(AUTHORITY_LEVELS.map((l) => l.name)).size).toBe(13);
    expect(AUTHORITY_LEVELS.map((l) => l.name)).toEqual([
      "Customer Support", "Quotation", "ERP / Sales Order", "HOD", "Assistant Manager", "Execution Team", "Material Planning", "Store", "Purchase", "Admin", "Finance", "AGM", "MD",
    ]);
    expect([1, 13].map(isLevelNo)).toEqual([true, true]);
    expect([0, 14, 1.5].map(isLevelNo)).toEqual([false, false, false]);
    expect(levelName(4)).toBe("HOD");
  });

  it("become 13 roles called 'Level N: name', beside the older roles and never with the same name as one", () => {
    expect(levelRoles).toHaveLength(13);
    expect(levelRoles.map((r) => r.name)).toEqual(AUTHORITY_LEVELS.map((l) => `Level ${l.no}: ${l.name}`));
    const older = DEFAULT_ROLES.filter((r) => r.authorityLevel == null).map((r) => r.name);
    expect(older).toEqual(expect.arrayContaining(["Admin", "HOD", "Store", "Accounts"]));
    expect(new Set(DEFAULT_ROLES.map((r) => r.name.toLowerCase())).size).toBe(DEFAULT_ROLES.length);
    expect(levelOfRoleName("Level 12: AGM")).toBe(12);
    expect(levelOfRoleName("HOD")).toBeNull();
  });

  it("every level uses only real permissions, sees prices and costs, and opens the same module doors as every role", () => {
    for (const r of levelRoles) {
      for (const p of r.permissions) expect(ALL_PERMISSIONS, `${r.name}: ${p}`).toContain(p);
      expect(r.permissions, r.name).toEqual(expect.arrayContaining(["money.sale_prices", "money.stock_costs", "payadv.access", "audio.use", "approvals.use", "hr.use", "events.view", "attendance.use"]));
      expect(new Set(r.permissions).size, `${r.name}: no permission twice`).toBe(r.permissions.length);
      expect(r.description.length, r.name).toBeLessThanOrEqual(200);
      expect(r.permissions, r.name).not.toContain("org.setup"); // setting up the organisation is for the Admin
      expect(r.permissions.filter((p) => SPLIT_PAIR.includes(p)).length, `${r.name}: approving bookings and recording their payments stay apart`).toBeLessThan(2);
    }
  });

  it("only levels 4, 5 and 6 are limited to the person's own departments", () => {
    expect(levelRoles.filter((r) => r.scopeOwnDepartments).map((r) => r.authorityLevel)).toEqual([4, 5, 6]);
  });

  it("the AGM (12) and MD (13) see everything and change nothing", () => {
    const same = levelRoles.find((r) => r.authorityLevel === 12)!.permissions.slice().sort();
    expect(levelRoles.find((r) => r.authorityLevel === 13)!.permissions.slice().sort()).toEqual(same);
    // orders.amounts only lets the amounts on the Orders board be seen. org.requests is the door to My approvals, where the AGM and the MD decide what the approval table gives them: it changes no record by itself.
    const changes = same.filter((p) => !/(\.view|\.view_all|^insights\.|^money\.|\.use$|\.access$|^org\.requests$|^orders\.amounts$)/.test(p));
    expect(changes).toEqual([]);
    expect(same).toEqual(expect.arrayContaining(["crm.view", "orders.view", "inventory.view", "insights.orders"]));
  });

  it("Quotation (2), ERP / Sales Order (3) and Finance (11) own CRM stages, so they can move enquiries (crm.edit); changing the stages, Settings and the users stay with Admin (issue #24)", () => {
    const has = (n: number) => levelRoles.find((r) => r.authorityLevel === n)!.permissions;
    for (const n of [1, 2, 3, 4, 5, 11]) expect(has(n), `Level ${n}`).toContain("crm.edit");
    for (const n of [6, 7, 8, 9, 10, 12, 13]) expect(has(n), `Level ${n}`).not.toContain("crm.edit");
    // No level can change the CRM stages or Settings > CRM (that needs crm.stages and settings.edit, which only Admin has).
    for (const r of levelRoles) for (const p of ["crm.stages", "crm.import", "settings.edit", "users.manage", "org.setup"] as const) expect(r.permissions, `${r.name}: ${p}`).not.toContain(p);
  });

  it("the work each level does is given where the app can do it today", () => {
    const has = (n: number) => levelRoles.find((r) => r.authorityLevel === n)!.permissions;
    expect(has(2)).toEqual(expect.arrayContaining(["quotes.edit", "quotes.status", "quotes.rates", "quotes.trf"]));
    expect(has(1)).toEqual(expect.arrayContaining(["quotes.trf"])); // Customer Support sends and receives the Test Request Form
    expect(has(4)).toEqual(expect.arrayContaining(["quotes.rates"])); // the head of a department keeps its customers' rates
    expect(has(12)).not.toContain("quotes.rates"); // the AGM and MD approve special rates, they do not keep them
    expect(has(3)).toEqual(expect.arrayContaining(["orders.po"]));
    expect(has(8)).toEqual(expect.arrayContaining(["inventory.receive", "inventory.adjust", "inventory.count"]));
    expect(has(9)).toEqual(expect.arrayContaining(["inventory.reorder", "inventory.suppliers"]));
    expect(has(10)).toEqual(expect.arrayContaining(["venues.bookings", "venues.bookings.approve"]));
    expect(has(10)).not.toContain("venues.payments.record");
    expect(has(11)).toEqual(expect.arrayContaining(["orders.billing", "orders.payments", "venues.payments.record", "payadv.finance"]));
    expect(has(11)).not.toContain("venues.bookings.approve");
  });

  it("Projects (Module 5): the head of a department plans, the Execution team runs tests, Material Planning and Store handle material, Management only looks", () => {
    const has = (n: number) => levelRoles.find((r) => r.authorityLevel === n)!.permissions;
    expect(has(4)).toEqual(expect.arrayContaining(["projects.view", "projects.edit", "projects.plan", "projects.run"]));
    expect(has(5)).toEqual(expect.arrayContaining(["projects.run"]));
    expect(has(5)).not.toContain("projects.plan"); // only the head of the department edits a plan
    expect(has(6)).toEqual(expect.arrayContaining(["projects.view", "projects.steps", "projects.run"]));
    expect(has(6)).not.toContain("projects.plan");
    for (const n of [7, 8]) expect(has(n), `level ${n}`).toEqual(expect.arrayContaining(["projects.material"]));
    for (const n of [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13]) expect(has(n), `level ${n}`).not.toContain("projects.material");
    for (const n of [12, 13]) expect(has(n).filter((p) => p.startsWith("projects.")), `level ${n}`).toEqual(["projects.view"]);
    expect(has(10).filter((p) => p.startsWith("projects."))).toEqual([]); // Admin (level 10) has no project work in ACDRI's list
  });

  it("Lab work (Module 6): the Execution team prepares, the Assistant Manager checks, the HOD approves, Management only looks, and only the Admin role sets Lab work up", () => {
    const has = (n: number) => levelRoles.find((r) => r.authorityLevel === n)!.permissions;
    const lab = (n: number) => has(n).filter((p) => p.startsWith("lab."));
    expect(lab(4)).toEqual(expect.arrayContaining(["lab.view", "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "lab.send"]));
    expect(lab(5)).toEqual(expect.arrayContaining(["lab.view", "lab.feasibility", "lab.review"]));
    expect(lab(5)).not.toEqual(expect.arrayContaining(["lab.authorise"])); // only the head of the department approves
    expect(lab(6)).toEqual(["lab.view", "lab.prepare"]); // the Execution team prepares job cards, data sheets and reports; it does not fill in feasibility forms, and checks or approves nothing
    expect(lab(2)).toEqual(["lab.view", "lab.feasibility"]); // Quotation checks feasibility, in-house or outsourced
    expect(lab(1)).toEqual(["lab.view", "lab.send"]); // Customer Support sends the issued report
    for (const n of [12, 13]) expect(lab(n), `level ${n}`).toEqual(["lab.view"]);
    expect(lab(10)).toEqual([]);
    for (const r of levelRoles) expect(r.permissions, `${r.name}: Settings > Lab work is for the Admin`).not.toContain("lab.settings");
    // Nobody holds the check and approve rights of a department without being limited to it, except Admin and Manager.
    for (const r of levelRoles.filter((x) => x.permissions.some((p) => p === "lab.review" || p === "lab.authorise"))) expect(r.scopeOwnDepartments, r.name).toBe(true);
  });

  it("Invoicing (Module 7): Level 3 makes sales orders and raises invoices, Finance (11) does the rest of the money-in work, the HOD and Levels 3 and 11 can ask to cancel", () => {
    const has = (n: number) => levelRoles.find((r) => r.authorityLevel === n)!.permissions;
    const inv = (n: number) => has(n).filter((p) => p.startsWith("invoicing."));
    expect(inv(3)).toEqual(["invoicing.view", "invoicing.so", "invoicing.raise", "invoicing.cancel"]);
    expect(inv(11)).toEqual(["invoicing.view", "invoicing.raise", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.cancel", "invoicing.settings", "invoicing.override"]);
    expect(inv(4)).toEqual(["invoicing.view", "invoicing.cancel"]); // the HOD sees their department's documents and may ask to cancel one
    for (const n of [12, 13]) expect(inv(n), `level ${n}`).toEqual(["invoicing.view"]); // Management only looks
    expect(inv(1)).toEqual(["invoicing.view", "invoicing.send"]); // Customer Support sends the invoice with the test reports (Pratik's answers 3 and 4)
    expect(inv(5)).toEqual(["invoicing.view"]); // the Assistant Manager sees their own department's invoices (answer 3)
    for (const n of [2, 6, 7, 8, 9, 10]) expect(inv(n), `level ${n}`).toEqual([]);
    // Only Finance enters e-invoice details, records payments and makes credit and debit notes.
    for (const p of ["invoicing.einvoice", "invoicing.payments", "invoicing.notes"]) {
      expect(levelRoles.filter((r) => r.permissions.includes(p as never)).map((r) => r.authorityLevel), p).toEqual([11]);
    }
    // Going past a PO balance or a credit note limit is Finance's alone (Admin holds every permission).
    expect(levelRoles.filter((r) => r.permissions.includes("invoicing.override")).map((r) => r.authorityLevel)).toEqual([11]);
    // The HOD's rights are limited to their own departments; Level 3 and Finance work across departments.
    expect(levelRoles.find((r) => r.authorityLevel === 4)!.scopeOwnDepartments).toBe(true);
    for (const n of [3, 11]) expect(levelRoles.find((r) => r.authorityLevel === n)!.scopeOwnDepartments).toBe(false);
  });
});
