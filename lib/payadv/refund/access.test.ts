import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  canSeeAllRefunds,
  canViewRefundRow,
  isNamedAuthority,
  isRefundSubmitter,
  mySubmittedRefundsWhere,
  namedAuthorityRefundsWhere,
  refundScopeWhere,
  type RefundScopeRow,
  type RefundViewer,
} from "./access";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AUTH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ME = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const viewer = (perms: string[], over: Partial<RefundViewer> = {}): RefundViewer => ({
  org: { id: ORG },
  user: { email: "Me@Example.org" },
  member: { id: ME, authorityId: null },
  perms: new Set(perms),
  ...over,
});

const row = (over: Partial<RefundScopeRow> = {}): RefundScopeRow => ({ orgId: ORG, submittedByEmail: "someone@example.org", submittedByMemberId: null, authorityId: AUTH, ...over });
const q = (sql: ReturnType<typeof refundScopeWhere>) => new PgDialect().sqlToQuery(sql);

describe("the submitter sees their own refund", () => {
  it("by sign-in email, ignoring case (the original's myRefundsWhere)", () => {
    expect(isRefundSubmitter(viewer(["view.own"]), row({ submittedByEmail: "ME@example.ORG" }))).toBe(true);
    expect(canViewRefundRow(viewer(["view.own"]), row({ submittedByEmail: "me@example.org" }))).toBe(true);
  });

  it("only by email: a refund whose email differs is not theirs even when their membership is on it (the original knows no other way)", () => {
    expect(isRefundSubmitter(viewer([]), row({ submittedByMemberId: ME }))).toBe(false);
  });

  it("not someone else's", () => {
    expect(isRefundSubmitter(viewer(["view.own"]), row())).toBe(false);
    expect(canViewRefundRow(viewer(["view.own", "submit.create"]), row())).toBe(false);
  });
});

describe("the Recommending Authority sees only refunds that name them", () => {
  const authority = viewer(["authority.act"], { member: { id: ME, authorityId: AUTH } });

  it("sees a refund that names their authority", () => {
    expect(isNamedAuthority(authority, row())).toBe(true);
    expect(canViewRefundRow(authority, row())).toBe(true);
  });

  it("does not see a refund that names another authority", () => {
    expect(canViewRefundRow(authority, row({ authorityId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }))).toBe(false);
  });

  it("needs authority.act: a linked person without it sees nothing through the link", () => {
    expect(canViewRefundRow(viewer(["view.own"], { member: { id: ME, authorityId: AUTH } }), row())).toBe(false);
  });

  it("a person with authority.act who is linked to no authority sees nothing through it", () => {
    expect(canViewRefundRow(viewer(["authority.act"]), row())).toBe(false);
  });
});

describe("Finance (refunds.view) sees every refund of the organisation, and no other organisation's", () => {
  it("sees all in its own organisation", () => {
    expect(canSeeAllRefunds(viewer(["refunds.view"]))).toBe(true);
    expect(canViewRefundRow(viewer(["refunds.view"]), row())).toBe(true);
  });

  it("finance.view alone is not enough: refunds have their own permission", () => {
    expect(canViewRefundRow(viewer(["finance.view"]), row())).toBe(false);
  });
});

describe("branch and department dashboards do not show refunds (as in the original)", () => {
  it("view.branch / view.department never grant a refund", () => {
    expect(canViewRefundRow(viewer(["view.branch", "view.department"]), row())).toBe(false);
  });
});

describe("another organisation's refund is never visible, whatever the person holds", () => {
  const everything = viewer(["refunds.view", "authority.act", "view.own", "approval.act"], { member: { id: ME, authorityId: AUTH } });
  const foreign = row({ orgId: OTHER, submittedByEmail: "me@example.org", submittedByMemberId: ME });

  it("not by row rule", () => {
    expect(canViewRefundRow(everything, foreign)).toBe(false);
    expect(isRefundSubmitter(everything, foreign)).toBe(false);
    expect(isNamedAuthority(everything, foreign)).toBe(false);
  });
});

describe("the SQL conditions always start from the organisation", () => {
  it("Finance: the organisation alone", () => {
    const { sql, params } = q(refundScopeWhere(viewer(["refunds.view"])));
    expect(sql).toContain('"org_id" = $1');
    expect(params).toEqual([ORG]);
    expect(sql).not.toContain(" or ");
  });

  it("a submitter: the organisation AND the sign-in email (case-insensitive, as the original)", () => {
    const { sql, params } = q(refundScopeWhere(viewer(["view.own"])));
    expect(sql).toMatch(/^\("pa_refund_requests"\."org_id" = \$1 and /);
    expect(sql).toContain("lower(");
    expect(params).toEqual([ORG, "Me@Example.org"]);
  });

  it("an authority adds the refunds that name them, still inside the organisation", () => {
    const { sql, params } = q(refundScopeWhere(viewer(["authority.act"], { member: { id: ME, authorityId: AUTH } })));
    expect(sql).toContain('"authority_id" = ');
    expect(params).toContain(AUTH);
    expect(params[0]).toBe(ORG);
  });

  it("assigned approvers add their refund ids only with approval.act", () => {
    const withIds = q(refundScopeWhere(viewer(["approval.act"]), ["11111111-1111-4111-8111-111111111111"]));
    expect(withIds.sql).toContain('"id" in (');
    const without = q(refundScopeWhere(viewer(["view.own"]), ["11111111-1111-4111-8111-111111111111"]));
    expect(without.sql).not.toContain('"id" in (');
  });

  it("the two building blocks", () => {
    expect(q(mySubmittedRefundsWhere(viewer([]))).params).toEqual([ORG, "Me@Example.org"]);
    expect(q(namedAuthorityRefundsWhere(viewer(["authority.act"], { member: { id: ME, authorityId: AUTH } }))).params).toEqual([ORG, AUTH]);
    expect(q(namedAuthorityRefundsWhere(viewer(["view.own"], { member: { id: ME, authorityId: AUTH } }))).sql).toBe("false");
    expect(q(namedAuthorityRefundsWhere(viewer(["authority.act"]))).sql).toBe("false");
  });
});
