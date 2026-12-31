import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { AUTOCLUSTER_GO_LIVE_ON, effectiveOff, MODULE_KEYS, MODULE_NEEDS, MODULE_REPLACES, moduleDependencyProblem, moduleExclusionProblem, moduleOfPermission, moduleReplaceNote, moduleSetProblem, modulesOfPublicPath, offFor, PRESETS, withoutOffModules, type ModuleKey } from "./modules";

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
    expect(offFor(AUTOCLUSTER_GO_LIVE_ON).sort()).toEqual(["admin", "attendance", "audio", "customers", "dashboard", "documents", "events", "incubation", "inventory", "invoicing", "lab", "maintenance", "orders", "organisation", "planning", "projects", "purchase", "quotations", "ratecard", "training"]); // Events and Attendance; Lab work arrives switched off arrive off until they are switched on
  });
  it("public website calls map to their module", () => {
    expect(["/halls", "/hall-bookings/AB12/verify", "/booking-rules", "/openings", "/enquiries", "/uploads/sign", "/gst/27ABC", "/ping"].map(modulesOfPublicPath)).toEqual([["venues"], ["venues"], ["venues"], ["openings"], ["crm"], ["crm", "openings"], [], []]);
  });
});

describe("Quotations and Organisation go live together (issue #30)", () => {
  const without = (...off: ModuleKey[]) => MODULE_KEYS.filter((k) => !off.includes(k));
  it("Quotations needs Organisation, Lab work needs Projects, Invoicing needs Quotations, Purchase needs Organisation, and nothing else needs anything", () => {
    expect(MODULE_NEEDS).toEqual({ quotations: "organisation", lab: "projects", invoicing: "quotations", purchase: "organisation" });
  });
  it("refuses Quotations on while Organisation is off, in plain words", () => {
    const p = moduleDependencyProblem(without("organisation"), without("quotations", "organisation"));
    expect(p).toMatch(/^Quotations can't be switched on while Organisation is off/);
    expect(p).toMatch(/Switch Organisation on first/);
  });
  it("refuses Organisation off while Quotations is on, in plain words", () => {
    const p = moduleDependencyProblem(without("organisation"), MODULE_KEYS);
    expect(p).toMatch(/^Organisation can't be switched off while Quotations is on/);
    expect(p).toMatch(/Switch Quotations off first/);
  });
  it("allows both on, both off, and Organisation on with Quotations off", () => {
    expect(moduleDependencyProblem(MODULE_KEYS, MODULE_KEYS)).toBeNull();
    expect(moduleDependencyProblem(without("quotations", "organisation", "invoicing", "purchase"), MODULE_KEYS)).toBeNull();
    expect(moduleDependencyProblem(without("quotations", "invoicing"), MODULE_KEYS)).toBeNull();
    expect(moduleDependencyProblem(without("quotations", "invoicing"), without("quotations", "organisation", "invoicing", "purchase"))).toBeNull();
  });
  it("allows both switched on in one save, when both were off (Pratham's catch on #30)", () => {
    expect(moduleDependencyProblem(MODULE_KEYS, without("quotations", "organisation", "purchase"))).toBeNull();
    expect(moduleDependencyProblem(MODULE_KEYS, without("quotations", "organisation", "purchase", "audio"))).toBeNull();
  });
  it("refuses Lab work on while Projects is off, and Projects off while Lab work is on, in plain words", () => {
    expect(moduleDependencyProblem(without("projects"), without("lab", "projects"))).toMatch(/^Lab work can't be switched on while Projects is off/);
    expect(moduleDependencyProblem(without("projects"), MODULE_KEYS)).toMatch(/^Projects can't be switched off while Lab work is on/);
    expect(moduleDependencyProblem(without("lab", "projects"), MODULE_KEYS)).toBeNull();
  });
  it("refuses Invoicing on while Quotations is off, and Quotations off while Invoicing is on, in plain words; Orders & Billing is not needed", () => {
    expect(moduleDependencyProblem(without("quotations"), without("invoicing", "quotations"))).toMatch(/^Invoicing can't be switched on while Quotations is off: a sales order is made from an accepted quotation\./);
    expect(moduleDependencyProblem(without("quotations"), MODULE_KEYS)).toMatch(/^Quotations can't be switched off while Invoicing is on: a sales order is made from an accepted quotation\./);
    expect(moduleDependencyProblem(without("orders"), MODULE_KEYS)).toBeNull(); // Invoicing has its own pages: the older Orders & Billing module can stay off
  });
  it("every ready-made set respects it", () => {
    for (const p of PRESETS) expect(moduleSetProblem(p.on, MODULE_KEYS), p.key).toBeNull();
    expect(moduleSetProblem(AUTOCLUSTER_GO_LIVE_ON)).toBeNull();
  });
  it("a database that is already in the broken state is only told to fix it, whatever else is changed", () => {
    expect(moduleDependencyProblem(without("organisation", "audio"), without("organisation"))).toMatch(/Quotations can't be switched on while Organisation is off/);
    expect(moduleDependencyProblem(without("organisation", "quotations", "invoicing", "purchase"), without("organisation"))).toBeNull();
  });
});

describe("Invoicing replaces Orders & Billing: the two are never both on", () => {
  const without = (...off: ModuleKey[]) => MODULE_KEYS.filter((k) => !off.includes(k));
  it("the only pair that replaces each other is Invoicing and Orders & Billing", () => {
    expect(MODULE_REPLACES).toEqual([["invoicing", "orders"]]);
  });
  it("refuses Orders & Billing switched on while Invoicing is on, in plain words", () => {
    expect(moduleExclusionProblem(MODULE_KEYS, without("orders"))).toBe(
      "Orders & Billing can't be switched on while Invoicing is on. Invoicing replaces Orders & Billing, so they can't both be on. Switch Invoicing off first, or leave Orders & Billing off.",
    );
  });
  it("refuses Invoicing switched on while Orders & Billing is on, in plain words", () => {
    expect(moduleExclusionProblem(MODULE_KEYS, without("invoicing"))).toBe(
      "Invoicing can't be switched on while Orders & Billing is on. Invoicing replaces Orders & Billing, so they can't both be on. Switch Orders & Billing off first, or leave Invoicing off.",
    );
  });
  it("refuses both on in one save, and a database that already has both on, with the same plain sentence", () => {
    const both = "Invoicing and Orders & Billing can't both be on. Invoicing replaces Orders & Billing, so they can't both be on. Switch one of them off.";
    expect(moduleExclusionProblem(MODULE_KEYS, without("invoicing", "orders"))).toBe(both);
    expect(moduleExclusionProblem(MODULE_KEYS, MODULE_KEYS)).toBe(both);
    expect(moduleExclusionProblem(without("audio"), MODULE_KEYS)).toBe(both);
    expect(moduleExclusionProblem(MODULE_KEYS)).toBe(both);
  });
  it("allows either one alone, neither, and the swap in one save", () => {
    expect(moduleExclusionProblem(without("orders"), MODULE_KEYS)).toBeNull();
    expect(moduleExclusionProblem(without("invoicing"), MODULE_KEYS)).toBeNull();
    expect(moduleExclusionProblem(without("invoicing", "orders"), MODULE_KEYS)).toBeNull();
    expect(moduleExclusionProblem(without("invoicing"), without("orders"))).toBeNull(); // Invoicing off, Orders & Billing on, in one save
    expect(moduleExclusionProblem(without("orders"), without("invoicing"))).toBeNull();
  });
  it("the combined check gives the needs rule first, then this one", () => {
    expect(moduleSetProblem(without("quotations"), without("invoicing", "quotations"))).toMatch(/^Invoicing can't be switched on while Quotations is off/);
    expect(moduleSetProblem(MODULE_KEYS, without("orders"))).toMatch(/^Orders & Billing can't be switched on while Invoicing is on/);
    expect(moduleSetProblem(without("orders"), MODULE_KEYS)).toBeNull();
  });
  it("\"Everything on\" leaves only Orders & Billing off, and the go-live set has neither", () => {
    expect(offFor(PRESETS.find((p) => p.key === "all")!.on)).toEqual(["orders"]);
    expect(AUTOCLUSTER_GO_LIVE_ON).not.toContain("invoicing");
    expect(AUTOCLUSTER_GO_LIVE_ON).not.toContain("orders");
  });
  it("each switch says so on the Settings > Modules screen, and no other module does", () => {
    expect(moduleReplaceNote("invoicing")).toBe("Replaces Orders & Billing: the two can't both be on.");
    expect(moduleReplaceNote("orders")).toBe("Replaced by Invoicing: the two can't both be on.");
    expect(MODULE_KEYS.filter((k) => moduleReplaceNote(k) !== null).sort()).toEqual(["invoicing", "orders"]);
  });
});

describe("effectiveOff: a new module arrives switched off on the real ERP only", () => {
  const today = MODULE_KEYS.filter((k) => k !== "meals"); // pretend Meals is a module this database has never been asked about
  it("on the real ERP (live), a module not yet known counts as off; known ones follow the off list", () => {
    expect(effectiveOff({ off: ["audio"], known: today }, true)).toEqual(["audio", "meals"]);
  });
  it("once Settings > Modules is saved (every module known), only the off list counts", () => {
    expect(effectiveOff({ off: ["audio"], known: MODULE_KEYS }, true)).toEqual(["audio"]);
  });
  it("the Vercel demo and Previews (not live) ignore the known list: new modules are on there", () => {
    expect(effectiveOff({ off: [], known: [] }, false)).toEqual([]);
    expect(effectiveOff({ off: ["audio", "no-such-module"], known: [] }, false)).toEqual(["audio"]);
  });
  it("a live database with no settings row yet has everything off", () => {
    expect(effectiveOff(undefined, true)).toEqual(MODULE_KEYS);
  });
});

describe("Settings > Modules runs its check when Save is pressed (issue #30)", () => {
  const src = readFileSync(path.join(__dirname, "../components/settings/module-switches.tsx"), "utf8");
  it("the rule is checked in one place, inside save, and not on each switch or ready-made set", () => {
    expect(src.match(/moduleSetProblem\(/g)).toHaveLength(1);
    expect(src.indexOf("moduleSetProblem(")).toBeGreaterThan(src.indexOf("const save = "));
    expect(src).not.toMatch(/const change = /);
  });
});
