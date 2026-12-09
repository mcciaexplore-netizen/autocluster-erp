import { describe, expect, it } from "vitest";
import { actionLabel } from "./audit-filters";
import { defaultEnrolRoleId, enrolEveryoneText, enrolFiltersFromParams, enrolMessage, enrolRoleProblem } from "./enrol";
import { DEFAULT_PA_ROLES } from "../permissions";

const role = (key: string) => {
  const t = DEFAULT_PA_ROLES.find((r) => r.key === key)!;
  return { id: key, key, name: t.name, permissions: t.permissions, dashboardScope: t.dashboardScope };
};

describe("which roles can be given to many ERP users at once", () => {
  it("allows plain roles and the Organisation Administrator, refuses branch / department and authority roles with a plain reason", () => {
    for (const k of ["EMPLOYEE", "ORG_ADMIN", "FINANCE_ALL", "FINANCE_NEFT", "FINANCE_CASH"]) expect(enrolRoleProblem(role(k)), k).toBeNull();
    expect(enrolRoleProblem(role("AUTHORITY"))).toMatch(/Recommending Authority.*under People/);
    expect(enrolRoleProblem(role("BRANCH"))).toMatch(/limited to one branch/);
    expect(enrolRoleProblem(role("DEPARTMENT"))).toMatch(/limited to one department/);
    // A role the organisation made that holds the authority permission is refused too, whatever it is called.
    expect(enrolRoleProblem({ key: null, name: "Checker", permissions: ["authority.act"], dashboardScope: null })).toMatch(/Recommending Authority/);
  });

  it("starts with the Employee role, otherwise the first usable one", () => {
    expect(defaultEnrolRoleId([{ id: "a", key: "FINANCE_ALL" }, { id: "b", key: "EMPLOYEE" }])).toBe("b");
    expect(defaultEnrolRoleId([{ id: "a", key: "FINANCE_ALL" }, { id: "c", key: null }])).toBe("a");
    expect(defaultEnrolRoleId([])).toBeNull();
  });
});

describe("messages", () => {
  it("says what happened in one plain sentence", () => {
    expect(enrolMessage({ enrolled: 3, reactivated: 0, skipped: [] }, "Employee")).toBe("3 people added as Employee.");
    expect(enrolMessage({ enrolled: 1, reactivated: 1, skipped: [{ name: "A", reason: "already a member" }, { name: "B", reason: "already a member" }] }, "Employee")).toBe(
      "1 person added as Employee (1 switched back on). 2 skipped: already a member.",
    );
    expect(enrolMessage({ enrolled: 0, reactivated: 0, skipped: [{ name: "A", reason: "already a member" }] }, "Employee")).toBe("Nobody was added. 1 skipped: already a member.");
  });

  it("the 'add everyone' confirmation states the number and that people may belong to several organisations", () => {
    const one = enrolEveryoneText("Alpha", "Employee", 12, 0);
    expect(one).toContain("12 people will be added to Alpha as Employee");
    expect(one).not.toMatch(/another organisation/);
    expect(enrolEveryoneText("Alpha", "Employee", 1, 1)).toMatch(/1 person will be added.*One of them already belongs to another organisation/);
    expect(enrolEveryoneText("Alpha", "Employee", 9, 4)).toMatch(/4 of them already belong to another organisation.*switch between organisations/);
  });

  it("the audit log shows the new actions in plain words", () => {
    expect(actionLabel("ERP_USER_ENROLLED")).toBe("ERP user enrolled");
    expect(actionLabel("ERP_USERS_ENROLLED")).toBe("ERP users enrolled");
  });
});

describe("filters", () => {
  it("reads the search from the address bar and trims it", () => {
    expect(enrolFiltersFromParams({})).toEqual({ q: undefined });
    expect(enrolFiltersFromParams({ q: "  asha " })).toEqual({ q: "asha" });
    expect(enrolFiltersFromParams({ q: ["a", "b"] })).toEqual({ q: undefined });
    expect(enrolFiltersFromParams({ q: "x".repeat(300) }).q).toHaveLength(80);
  });
});
