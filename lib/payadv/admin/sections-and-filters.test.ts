import { describe, expect, it } from "vitest";
import { ALL_PA_PERMISSIONS, DEFAULT_PA_ROLES, type PaPermission } from "../permissions";
import { filterMembers, isUuid, memberFiltersFromParams } from "./member-filters";
import { ADMIN_SECTIONS, sectionsFor } from "./sections";

const permsOf = (key: string) => new Set<PaPermission>(DEFAULT_PA_ROLES.find((r) => r.key === key)!.permissions);

describe("back office sections", () => {
  it("every section is opened by a real permission and has a unique address under the Payment Desk", () => {
    expect(new Set(ADMIN_SECTIONS.map((s) => s.href)).size).toBe(ADMIN_SECTIONS.length);
    for (const s of ADMIN_SECTIONS) {
      expect(ALL_PA_PERMISSIONS).toContain(s.perm);
      expect(s.href).toMatch(/^\/(settings\/)?payment-desk\//);
      expect(s.title.length).toBeGreaterThan(1);
    }
  });

  it("an administrator sees every section, a person with only submit rights sees none", () => {
    const admin = permsOf("ORG_ADMIN");
    expect(sectionsFor((p) => admin.has(p))).toHaveLength(ADMIN_SECTIONS.length);
    const employee = permsOf("EMPLOYEE");
    expect(sectionsFor((p) => employee.has(p))).toEqual([]);
  });

  it("each back-office permission shows only its own sections", () => {
    const only = (perm: PaPermission) => sectionsFor((p) => p === perm).map((s) => s.href);
    expect(only("org.audit")).toEqual(["/settings/payment-desk/audit"]);
    expect(only("org.users")).toEqual(["/settings/payment-desk/members", "/settings/payment-desk/roles"]);
    expect(only("org.workflows")).toEqual(["/settings/payment-desk/workflows"]);
    expect(only("org.settings")).toContain("/settings/payment-desk/organisation");
    expect(only("org.settings")).not.toContain("/settings/payment-desk/members");
  });
});

describe("people list filters", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const rows = [
    { name: "Asha Kulkarni", email: "asha@x.test", isActive: true, roles: [{ id: A }] },
    { name: "Bala Joshi", email: null, isActive: false, roles: [{ id: "other" }] },
    { name: "Chitra Rao", email: "CHITRA@x.test", isActive: true, roles: [] },
  ];

  it("reads only what it understands from the address bar", () => {
    expect(memberFiltersFromParams({})).toEqual({ q: undefined, role: undefined, status: undefined });
    expect(memberFiltersFromParams({ q: "  asha ", role: A, status: "OFF" })).toEqual({ q: "asha", role: A, status: "off" });
    expect(memberFiltersFromParams({ role: "not-an-id", status: "weird", q: ["a", "b"] })).toEqual({ q: undefined, role: undefined, status: undefined });
    expect(memberFiltersFromParams({ q: "x".repeat(500) }).q).toHaveLength(80);
    expect(isUuid(A)).toBe(true);
    expect(isUuid("nope")).toBe(false);
  });

  it("filters by text (name or email), role and status", () => {
    expect(filterMembers(rows, {}).map((r) => r.name)).toHaveLength(3);
    expect(filterMembers(rows, { q: "chitra" }).map((r) => r.name)).toEqual(["Chitra Rao"]);
    expect(filterMembers(rows, { q: "KULK" }).map((r) => r.name)).toEqual(["Asha Kulkarni"]);
    expect(filterMembers(rows, { role: A }).map((r) => r.name)).toEqual(["Asha Kulkarni"]);
    expect(filterMembers(rows, { status: "off" }).map((r) => r.name)).toEqual(["Bala Joshi"]);
    expect(filterMembers(rows, { status: "active" }).map((r) => r.name)).toEqual(["Asha Kulkarni", "Chitra Rao"]);
    expect(filterMembers(rows, { q: "asha", status: "off" })).toEqual([]);
  });
});
