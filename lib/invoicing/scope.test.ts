import { describe, expect, it } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { deptsForSql, seesDept, viewDepts } from "./scope";

const roleOf = (name: string) => {
  const r = DEFAULT_ROLES.find((x) => x.name === name);
  if (!r) throw new Error(`no role ${name}`);
  return r;
};
const grantsOf = (name: string, depts: string[] = ["RPT"]) => buildGrants([{ scopeOwnDepartments: roleOf(name).scopeOwnDepartments, permissions: roleOf(name).permissions }], { allDepartments: false, departments: depts });

describe("which departments' invoices a person sees (Pratik's answer 3)", () => {
  it("a head of department and an Assistant Manager see only their own departments", () => {
    expect(viewDepts({ grants: grantsOf("Level 4: HOD", ["RPT", "ENV"]) })).toEqual(["RPT", "ENV"]);
    expect(viewDepts({ grants: grantsOf("Level 5: Assistant Manager") })).toEqual(["RPT"]);
    expect(viewDepts({ grants: grantsOf("HOD") })).toEqual(["RPT"]);
  });

  it("Finance, ERP / Sales Order, the AGM, the MD, Customer Support, Admin and Manager see every department", () => {
    for (const name of ["Level 11: Finance", "Level 3: ERP / Sales Order", "Level 12: AGM", "Level 13: MD", "Level 1: Customer Support", "Admin", "Manager", "Accounts"]) {
      expect(viewDepts({ grants: grantsOf(name) }), name).toBeNull();
    }
  });

  it("a person without the permission, or a limited person with no department, sees nothing", () => {
    expect(viewDepts({ grants: {} })).toEqual([]);
    expect(viewDepts({ grants: grantsOf("Level 4: HOD", []) })).toEqual([]);
    expect(seesDept([], "RPT")).toBe(false);
    expect(deptsForSql([])).toEqual(["-"]);
  });

  it("a record is seen when its department is in the list, or the person sees all; a record with no department only by someone who sees all", () => {
    expect(seesDept(null, "ENV")).toBe(true);
    expect(seesDept(null, "")).toBe(true);
    expect(seesDept(["RPT"], "RPT")).toBe(true);
    expect(seesDept(["RPT"], "ENV")).toBe(false);
    expect(seesDept(["RPT"], "")).toBe(false);
    expect(seesDept(["RPT"], null)).toBe(false);
  });
});

describe("who may send an invoice with its test reports (Pratik's answer 4)", () => {
  it("Customer Support may see and send; the Assistant Manager may only see; the HOD may only see and ask to cancel", () => {
    const has = (name: string, p: string) => roleOf(name).permissions.includes(p as never);
    expect(has("Level 1: Customer Support", "invoicing.view") && has("Level 1: Customer Support", "invoicing.send")).toBe(true);
    expect(has("Level 1: Customer Support", "invoicing.raise")).toBe(false);
    expect(has("Level 5: Assistant Manager", "invoicing.view")).toBe(true);
    expect(has("Level 5: Assistant Manager", "invoicing.send")).toBe(false);
    expect(has("Level 4: HOD", "invoicing.send")).toBe(false);
    expect(has("Accounts", "invoicing.send") && has("Manager", "invoicing.send") && has("Admin", "invoicing.send")).toBe(true);
  });
});
