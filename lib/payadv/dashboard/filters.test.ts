import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { baseFilterCondition, dashboardCountFields, dashboardFilterCondition, dashboardOrderBy, decisionCondition, hasActiveFilters, parseDashboardFilters, readDashboardCounts, searchCondition, submittedRangeConditions } from "./filters";

const render = (condition: SQL | undefined) => new PgDialect().sqlToQuery(condition!);

describe("URL state (port of dashboard-filters.test)", () => {
  it("reads stage, decision, search and dates; ignores anything unknown or malformed", () => {
    expect(parseDashboardFilters({ stage: "received_in_process", decision: "sent_back", q: "  Fintric ", dateFrom: "2026-10-01", dateTo: "2026-10-31" }, { decision: true })).toEqual({
      stage: "received_in_process",
      decision: "sent_back",
      q: "Fintric",
      dateFrom: "2026-10-01",
      dateTo: "2026-10-31",
    });
    expect(parseDashboardFilters({ stage: "nonsense", decision: "approved", q: "   ", dateFrom: "2026-02-30", dateTo: "31/10/2026" }, { decision: true })).toEqual({});
    expect(parseDashboardFilters({ stage: "all" }, { decision: true })).toEqual({});
  });

  it("knows the extra approval-level stages an organisation adds", () => {
    expect(parseDashboardFilters({ stage: "approval_2" }, { decision: false }).stage).toBe("approval_2");
  });

  it("Decision is only read where the tab has a Decision column (History)", () => {
    expect(parseDashboardFilters({ decision: "rejected" }, { decision: false }).decision).toBeUndefined();
  });

  it("a long search is cut to 100 characters; arrays use the first value", () => {
    expect(parseDashboardFilters({ q: "x".repeat(150) }, { decision: false }).q).toHaveLength(100);
    expect(parseDashboardFilters({ stage: ["sent_back", "rejected"] }, { decision: false }).stage).toBe("sent_back");
  });

  it("reads the sort; an unknown one is ignored; the sort is not a filter", () => {
    expect(parseDashboardFilters({ sort: "amount_desc" }, { decision: false }).sort).toBe("amount_desc");
    expect(parseDashboardFilters({ sort: "drop table" }, { decision: false }).sort).toBeUndefined();
    expect(hasActiveFilters({ sort: "amount_asc" })).toBe(false);
    expect(dashboardOrderBy(undefined)).toBeUndefined();
    expect(dashboardOrderBy("amount_desc")).toHaveLength(2);
  });

  it("knows when any filter is active", () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ dateTo: "2026-10-31" })).toBe(true);
  });
});

describe("conditions", () => {
  it("search covers reference numbers, payee and particulars, case-insensitive, with wildcards escaped", () => {
    const { sql, params } = render(searchCondition("50%_off\\"));
    for (const column of ["serial_no", "cash_voucher_no", "payee_name", "nature_of_expenditure"]) expect(sql).toContain(`"pa_requests"."${column}" ilike $`);
    expect(params[0]).toBe("%50\\%\\_off\\\\%");
  });

  it("date range is inclusive by IST calendar day on the submitted time", () => {
    const [from, to] = submittedRangeConditions("2026-10-01", "2026-10-31");
    expect(render(from).sql).toContain('"pa_requests"."submitted_at" >= $');
    expect(render(from).params[0]).toBe(new Date("2026-09-30T18:30:00.000Z").toISOString());
    expect(render(to).sql).toContain('"pa_requests"."submitted_at" < $');
    expect(render(to).params[0]).toBe(new Date("2026-10-31T18:30:00.000Z").toISOString());
  });

  it("decision matches the History column: Rejected, else Recommended when recommended, else Sent Back", () => {
    expect(render(decisionCondition("rejected")).sql).toContain("\"pa_requests\".\"status\" = 'REJECTED'");
    expect(render(decisionCondition("recommended")).sql).toContain('"pa_requests"."authority_approved_at" is not null');
    expect(render(decisionCondition("sent_back")).sql).toContain('"pa_requests"."authority_approved_at" is null');
    expect(render(decisionCondition("sent_back")).sql).toContain('"pa_requests"."status" <> $');
  });

  it("for someone who is also an approval-level member, a decision can also be what THEIR level decided", () => {
    const own = render(decisionCondition("recommended", { authorityId: "11111111-1111-4111-8111-111111111111", memberId: "22222222-2222-4222-8222-222222222222" }));
    expect(own.sql).toContain("pa_request_approvals");
    expect(own.params).toContain("APPROVED");
    const levelOnly = render(decisionCondition("rejected", { authorityId: null, memberId: "22222222-2222-4222-8222-222222222222" }));
    expect(levelOnly.sql).toContain("pa_request_approvals");
    expect(levelOnly.params).toContain("REJECTED");
  });

  it("filters combine with AND: stage, decision, search and dates", () => {
    const { sql } = render(dashboardFilterCondition({ stage: "sent_back", decision: "sent_back", q: "abc", dateFrom: "2026-10-01" }));
    expect(sql).toContain("ilike");
    expect(sql).toContain('"pa_requests"."submitted_at" >= $');
    expect(sql).toContain('"pa_requests"."status" = $');
    expect(sql).toContain('"pa_requests"."authority_approved_at" is null');
    expect(dashboardFilterCondition({})).toBeUndefined();
    expect(baseFilterCondition({ stage: "sent_back" })).toBeUndefined();
  });
});

describe("counts", () => {
  it("one count per stage and decision, each in a FILTER clause; stage counts ignore the chosen stage, decision counts ignore the chosen decision", () => {
    const fields = dashboardCountFields({ stage: "rejected", decision: "recommended", q: "abc" });
    expect(Object.keys(fields)).toEqual(expect.arrayContaining(["total", "all", "stage_waiting_authority", "stage_rejected", "decision_recommended", "decision_sent_back", "decision_rejected"]));
    const stageSql = render(fields.stage_sent_back).sql;
    expect(stageSql).toContain("count(*) filter (where");
    expect(stageSql).toContain("ilike");
    expect(stageSql).toContain('"pa_requests"."authority_approved_at" is not null');
    const decisionQuery = render(fields.decision_sent_back);
    expect(decisionQuery.params).toContain("REJECTED");
    expect(decisionQuery.sql).not.toContain('"pa_requests"."authority_approved_at" is not null');
    expect(render(fields.total).sql).toBe("count(*)::int");
  });

  it("adds a count per extra approval level", () => {
    expect(Object.keys(dashboardCountFields({}, 2))).toEqual(expect.arrayContaining(["stage_approval_1", "stage_approval_2"]));
    expect(Object.keys(dashboardCountFields({}, 0))).not.toContain("stage_approval_1");
  });

  it("reads a count row, treating anything missing as 0", () => {
    const counts = readDashboardCounts({ total: 7, all: "5", stage_sent_back: 2, decision_rejected: 1 });
    expect(counts.total).toBe(7);
    expect(counts.all).toBe(5);
    expect(counts.stages.sent_back).toBe(2);
    expect(counts.stages.rejected).toBe(0);
    expect(counts.decisions.rejected).toBe(1);
    expect(readDashboardCounts(undefined).all).toBe(0);
  });
});
