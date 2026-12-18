import { describe, expect, it } from "vitest";
import { ALL_PA_PERMISSIONS, DEFAULT_PA_ROLES } from "../permissions";
import { FieldProblem, checkRoleChoice, cleanPersonEmail, cleanPersonMobile, cleanPersonName, roleNeedsAuthorityLink, type RoleLite } from "./members";
import { cleanRoleEdit, copyName, permissionGroups, roleWarnings } from "./roles";
import { AUDIT_PAGE_SIZE, auditFiltersFromParams, auditQuery, isIsoDate, likeEscape, summarizeDetails } from "./audit-filters";

const lite = (key: string, id = key): RoleLite => {
  const t = DEFAULT_PA_ROLES.find((r) => r.key === key)!;
  return { id, key, name: t.name, permissions: t.permissions, dashboardScope: t.dashboardScope };
};
const orgRoles = ["ORG_ADMIN", "EMPLOYEE", "AUTHORITY", "BRANCH", "DEPARTMENT"].map((k) => lite(k));

describe("person fields", () => {
  it("cleans name, email and mobile like the ERP's Users page", () => {
    expect(cleanPersonName("  Asha   Kulkarni ")).toBe("Asha Kulkarni");
    expect(() => cleanPersonName("A")).toThrow(FieldProblem);
    expect(cleanPersonEmail(" Asha@People.TEST ")).toBe("asha@people.test");
    expect(() => cleanPersonEmail("asha")).toThrow(/doesn't look right/);
    expect(cleanPersonMobile("+91 98220 12345")).toBe("9822012345");
    expect(cleanPersonMobile("")).toBeNull();
    expect(cleanPersonMobile(null)).toBeNull();
    expect(() => cleanPersonMobile("12345")).toThrow(/10-digit/);
  });
});

describe("roles given to a person", () => {
  it("needs at least one role, all from the organisation", () => {
    expect(checkRoleChoice(orgRoles, { roleIds: [] })).toMatchObject({ ok: false });
    const foreign = checkRoleChoice(orgRoles, { roleIds: ["EMPLOYEE", "from-another-organisation"] });
    expect(!foreign.ok && foreign.message).toMatch(/could not be found/);
    expect(checkRoleChoice(orgRoles, { roleIds: ["EMPLOYEE", "EMPLOYEE"] })).toMatchObject({ ok: true });
  });

  it("a branch or department role names which one", () => {
    const r = checkRoleChoice(orgRoles, { roleIds: ["BRANCH"] });
    expect(!r.ok && r.message).toMatch(/choose the branch/);
    expect(checkRoleChoice(orgRoles, { roleIds: ["BRANCH"], scopes: { BRANCH: "Pune" } })).toMatchObject({ ok: true });
    expect(checkRoleChoice(orgRoles, { roleIds: ["DEPARTMENT"], scopes: { DEPARTMENT: "  " } })).toMatchObject({ ok: false });
  });

  it("a Recommending Authority role needs the authority link", () => {
    const r = checkRoleChoice(orgRoles, { roleIds: ["AUTHORITY"] });
    expect(!r.ok && r.message).toMatch(/Recommending Authority/);
    expect(checkRoleChoice(orgRoles, { roleIds: ["AUTHORITY"], authorityId: "a1" })).toMatchObject({ ok: true });
  });

  it("the Organisation Administrator role holds every permission but does not need an authority link", () => {
    expect(orgRoles[0].permissions).toContain("authority.act");
    expect(roleNeedsAuthorityLink(orgRoles[0])).toBe(false);
    expect(roleNeedsAuthorityLink(orgRoles.find((r) => r.id === "AUTHORITY")!)).toBe(true);
    expect(checkRoleChoice(orgRoles, { roleIds: ["ORG_ADMIN"] })).toMatchObject({ ok: true });
    // A role the organisation made that holds the permission still needs the link, whatever it is called.
    expect(roleNeedsAuthorityLink({ key: null, permissions: ["authority.act"] })).toBe(true);
  });
});

describe("role form", () => {
  it("drops unknown permissions and keeps the screen's order", () => {
    const r = cleanRoleEdit({ name: "  Clerk ", description: " does things ", permissions: ["view.own", "nonsense", "submit.create", "view.own"], dashboardScope: null });
    expect(r).toEqual({ ok: true, role: { name: "Clerk", description: "does things", permissions: ["submit.create", "view.own"], dashboardScope: null } });
  });

  it("checks the name and the scope", () => {
    expect(cleanRoleEdit({ name: "x", description: "", permissions: [], dashboardScope: null }).ok).toBe(false);
    expect(cleanRoleEdit({ name: "x".repeat(41), description: "", permissions: [], dashboardScope: null }).ok).toBe(false);
    expect(cleanRoleEdit({ name: "Okay", description: "", permissions: [], dashboardScope: "self" }).ok).toBe(false);
    expect(cleanRoleEdit({ name: "Okay", description: "", permissions: [], dashboardScope: "branch" })).toMatchObject({ ok: true, role: { dashboardScope: "branch" } });
  });

  it("groups every permission once, under the groups of lib/payadv/permissions.ts", () => {
    const groups = permissionGroups();
    expect(groups.flatMap((g) => g.items.map((i) => i.key)).sort()).toEqual([...ALL_PA_PERMISSIONS].sort());
    expect(groups.map((g) => g.group)).toContain("Back office");
    expect(groups.find((g) => g.group === "Back office")?.items.map((i) => i.key)).toEqual(["org.settings", "org.users", "org.workflows", "org.audit"]);
  });

  it("warns about a scope that does nothing, but only warns", () => {
    expect(roleWarnings(["view.branch"], null).join(" ")).toMatch(/limited to one branch/);
    expect(roleWarnings(["view.branch"], "branch")).toEqual([]);
    expect(roleWarnings(["view.own"], "department").join(" ")).toMatch(/one department/);
    expect(roleWarnings(["view.branch", "view.department"], null)).toEqual([]);
    expect(roleWarnings(["finance.pay_neft"], null).join(" ")).toMatch(/Finance dashboard/);
    for (const t of DEFAULT_PA_ROLES) expect(roleWarnings(t.permissions, t.dashboardScope), t.key).toEqual([]);
  });

  it("names a copy with a free name", () => {
    expect(copyName("Finance", ["Finance"])).toBe("Finance (copy)");
    expect(copyName("Finance", ["Finance", "finance (copy)"])).toBe("Finance (copy 2)");
    expect(copyName("Finance", ["Finance", "Finance (copy)", "Finance (copy 2)"])).toBe("Finance (copy 3)");
    expect(copyName("x".repeat(40), []).length).toBeLessThanOrEqual(40);
  });
});

describe("audit filters", () => {
  it("reads only valid values from the address bar", () => {
    const f = auditFiltersFromParams({ from: "2026-04-01", to: "2026-02-30", action: "SUBMITTED", actor: " Asha ", serial: "MCCIA/2026-27/0001", page: "3" });
    expect(f).toEqual({ from: "2026-04-01", to: undefined, action: "SUBMITTED", actor: "Asha", serial: "MCCIA/2026-27/0001", page: 3 });
    expect(auditFiltersFromParams({ page: "-4" }).page).toBe(1);
    expect(auditFiltersFromParams({ page: "abc" }).page).toBe(1);
    expect(auditFiltersFromParams({ from: ["2026-01-01"] }).from).toBeUndefined();
    expect(AUDIT_PAGE_SIZE).toBeGreaterThan(0);
  });

  it("checks dates", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-2-1")).toBe(false);
  });

  it("builds the query string for paging and escapes like patterns", () => {
    expect(auditQuery({ action: "X", page: 1 }, 2)).toBe("?action=X&page=2");
    expect(auditQuery({ page: 1 }, 1)).toBe("");
    expect(likeEscape("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });

  it("summarises details briefly", () => {
    expect(summarizeDetails(null)).toBe("");
    expect(summarizeDetails({ a: 1, b: "two", c: { d: 3 } })).toBe('a: 1; b: two; c: {"d":3}');
    expect(summarizeDetails("x".repeat(300), 20)).toHaveLength(20);
  });
});
