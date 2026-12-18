import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { PaContext } from "../context";
import { approvalsWhere, authorityHistoryWhere, authorityPendingWhere, ownRequestsWhere, resolveApprovalsTab, resolveTeamGrant, teamGrantLabel, teamGrantWhere, teamGrantsFor } from "./scope";

const render = (c: Parameters<PgDialect["sqlToQuery"]>[0]) => new PgDialect().sqlToQuery(c);
const AUTH = "11111111-1111-4111-8111-111111111111";

describe("which tab opens", () => {
  it("an executive authority opens on the executive dashboard unless another tab is named", () => {
    expect(resolveApprovalsTab(undefined, true)).toBe("executive");
    expect(resolveApprovalsTab("executive", true)).toBe("executive");
    expect(resolveApprovalsTab("pending", true)).toBe("pending");
    expect(resolveApprovalsTab("history", true)).toBe("history");
  });

  it("nobody else is ever given the executive tab, whatever the address says", () => {
    expect(resolveApprovalsTab("executive", false)).toBe("pending");
    expect(resolveApprovalsTab(undefined, false)).toBe("pending");
    expect(resolveApprovalsTab("history", false)).toBe("history");
  });
});

describe("approvals base conditions", () => {
  it("Pending is SUBMITTED, addressed to the authority, neither recommended nor sent back", () => {
    const { sql, params } = render(authorityPendingWhere(AUTH));
    expect(sql).toContain('"pa_requests"."recommending_authority_id" = $');
    expect(sql).toContain('"pa_requests"."status" = $');
    expect(sql).toContain('"pa_requests"."authority_approved_at" is null');
    expect(sql).toContain('"pa_requests"."authority_rejected_at" is null');
    expect(params).toEqual([AUTH, "SUBMITTED"]);
  });

  it("History is what the authority recommended, sent back, or what was finally rejected", () => {
    const { sql, params } = render(authorityHistoryWhere(AUTH));
    expect(sql).toContain('"pa_requests"."authority_approved_at" is not null');
    expect(sql).toContain('"pa_requests"."authority_rejected_at" is not null');
    expect(params).toEqual([AUTH, "REJECTED"]);
  });

  it("combines the authority's queue with the approval levels' queue, and shows nothing for a person with neither", () => {
    const both = render(approvalsWhere("pending", { authorityId: AUTH, canAuthority: true, pendingLevelRequestIds: ["r1"], actedRequestIds: [] }));
    expect(both.sql).toContain(" or ");
    expect(both.sql).toContain('"pa_requests"."id" in (');
    const none = render(approvalsWhere("history", { authorityId: null, canAuthority: false, pendingLevelRequestIds: ["r1"], actedRequestIds: [] }));
    expect(none.sql).toBe("false");
    const levelsOnly = render(approvalsWhere("history", { authorityId: null, canAuthority: false, pendingLevelRequestIds: [], actedRequestIds: ["r9"] }));
    expect(levelsOnly.params).toEqual(["r9"]);
    expect(levelsOnly.sql).not.toContain("recommending_authority_id");
  });

  it("an authority linked to nobody gets no authority queue even with the permission", () => {
    expect(render(approvalsWhere("pending", { authorityId: null, canAuthority: true, pendingLevelRequestIds: [], actedRequestIds: [] })).sql).toBe("false");
  });
});

describe("my requests and team", () => {
  const ctx = (perms: string[], branches: string[] = [], departments: string[] = []) =>
    ({ user: { email: " Me@Example.org " }, member: { id: "m1" }, perms: new Set(perms), scopes: { branches, departments } }) as unknown as PaContext;

  it("my requests match the sign-in e-mail (case-insensitive) or the membership", () => {
    const { sql, params } = render(ownRequestsWhere(ctx(["view.own"])));
    expect(sql).toContain('lower("pa_requests"."submitted_by_email") = $');
    expect(sql).toContain('"pa_requests"."submitted_by_member_id" = $');
    expect(params).toEqual(["me@example.org", "m1"]);
  });

  it("the team grants are the branches and departments of the person's roles, once each, only with the matching permission", () => {
    const c = ctx(["view.branch", "view.department"], ["Pune", "pune", "Mumbai"], ["Sales"]);
    expect(teamGrantsFor(c).map((g) => g.key)).toEqual(["branch:Pune", "branch:Mumbai", "department:Sales"]);
    expect(teamGrantsFor(ctx(["view.branch"], ["Pune"], ["Sales"])).map((g) => g.key)).toEqual(["branch:Pune"]);
    expect(teamGrantsFor(ctx(["view.own"], ["Pune"], ["Sales"]))).toEqual([]);
  });

  it("the address can only pick among the person's own grants, never name another branch", () => {
    const grants = teamGrantsFor(ctx(["view.branch"], ["Pune", "Mumbai"]));
    expect(resolveTeamGrant(grants, "branch:Mumbai")?.value).toBe("Mumbai");
    expect(resolveTeamGrant(grants, "branch:mumbai")?.value).toBe("Mumbai");
    expect(resolveTeamGrant(grants, "branch:Delhi")?.value).toBe("Pune");
    expect(resolveTeamGrant(grants, undefined)?.value).toBe("Pune");
    expect(resolveTeamGrant([], "branch:Pune")).toBeUndefined();
  });

  it("filters the team by branch or by the submitter's department, case-insensitively, and names the grant", () => {
    const [branch, department] = teamGrantsFor(ctx(["view.branch", "view.department"], ["Pune"], ["Sales"]));
    expect(render(teamGrantWhere(branch)).sql).toContain('lower("pa_requests"."branch") = lower($');
    expect(render(teamGrantWhere(department)).sql).toContain('lower("pa_requests"."submitted_by_department") = lower($');
    expect(teamGrantLabel(branch)).toBe("Branch: Pune");
    expect(teamGrantLabel(department)).toBe("Department: Sales");
  });
});
