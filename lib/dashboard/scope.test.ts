import { describe, expect, it } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { dashboardDepartments, visibleCards } from "./scope";
import type { DashboardCard } from "./types";

const card = (key: string, needs: DashboardCard["needs"], byDepartment: boolean): DashboardCard => ({
  key,
  module: "crm",
  title: key,
  description: key,
  needs,
  byDepartment,
  usesRange: true,
  load: async () => ({}),
});

const CARDS = [card("enquiries", ["crm.view"], true), card("quotations", ["quotes.view"], false), card("projects", ["projects.view"], true), card("approvals", ["dashboard.view"], false)];

function user(roleNames: string[], opts: { depts?: string[]; all?: boolean; extra?: string[] } = {}): CurrentUser {
  const roles = roleNames.map((n, i) => {
    const def = DEFAULT_ROLES.find((r) => r.name === n)!;
    return { id: i + 1, name: n, permissions: [...def.permissions, ...(opts.extra ?? [])], scopeOwnDepartments: !!def.scopeOwnDepartments };
  });
  const depts = opts.depts ?? [];
  return {
    id: "u",
    authUserId: "t",
    sessionId: "t",
    name: "Demo Person",
    email: "demo@example.test",
    mobile: null,
    teamMemberId: "m",
    mustChangePassword: false,
    isDemo: false,
    allDepartments: opts.all ?? false,
    departments: depts,
    roles: roles.map((r) => ({ id: r.id, name: r.name })),
    grants: buildGrants(
      roles.map((r) => ({ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions })),
      { allDepartments: opts.all ?? false, departments: depts },
    ),
  } as CurrentUser;
}

describe("the dashboard: who sees which cards", () => {
  it("a head of department is limited to their own departments", () => {
    expect(dashboardDepartments(user(["Level 4: HOD"], { depts: ["ENV"] }))).toEqual(["ENV"]);
    expect(dashboardDepartments(user(["Level 5: Assistant Manager"], { depts: ["ENV", "PPF"] }))).toEqual(["ENV", "PPF"]);
  });

  it("the AGM, MD, Accounts and the Admin role are not limited", () => {
    expect(dashboardDepartments(user(["Level 12: AGM"], { all: true }))).toBeNull();
    expect(dashboardDepartments(user(["Level 13: MD"], { all: true }))).toBeNull();
    expect(dashboardDepartments(user(["Level 11: Finance"], { all: true }))).toBeNull();
    expect(dashboardDepartments(user(["Admin"], { all: true }))).toBeNull();
    // Someone who holds a head's role and a wider one is not limited.
    expect(dashboardDepartments(user(["Level 4: HOD", "Level 11: Finance"], { depts: ["ENV"] }))).toBeNull();
  });

  it("a person limited to their departments sees only the cards that can be limited, and only for modules they may open", () => {
    const hod = user(["Level 4: HOD"], { depts: ["ENV"] });
    const keys = visibleCards(hod, CARDS).map((c) => c.key);
    expect(keys).not.toContain("quotations"); // no department on a quotation
    expect(keys).not.toContain("approvals"); // not limitable
  });

  it("someone with every department sees every card the module rights allow", () => {
    const md = user(["Level 13: MD"], { all: true });
    const keys = visibleCards(md, CARDS).map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["enquiries", "quotations", "projects", "approvals"]));
  });

  it("a person without the module's view right does not get its card", () => {
    const none = user(["Level 6: Execution Team"], { depts: ["ENV"] });
    expect(visibleCards(none, CARDS).map((c) => c.key)).not.toContain("approvals"); // dashboard.view is not given to Level 6
  });
});
