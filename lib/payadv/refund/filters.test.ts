import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { buildRefundWhere, hasRefundFilters, isRealDate, parseRefundFilterParams } from "./filters";

const BRANCHES = ["SB Road Office", "Tilak Road Office"];
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("parseRefundFilterParams", () => {
  it("reads branch and the two dates from the address bar", () => {
    expect(parseRefundFilterParams({ branch: "SB Road Office", dateFrom: "2026-04-01", dateTo: "2026-11-30" }, BRANCHES)).toEqual({ branch: "SB Road Office", dateFrom: "2026-04-01", dateTo: "2026-11-30" });
  });

  it("ignores a branch the organisation does not have, and dates that are not real", () => {
    const r = parseRefundFilterParams({ branch: "Another Org Branch", dateFrom: "2026-02-30", dateTo: "yesterday" }, BRANCHES);
    expect(r).toEqual({ branch: undefined, dateFrom: undefined, dateTo: undefined });
    expect(hasRefundFilters(r)).toBe(false);
  });

  it("takes the first value of a repeated parameter and reads URLSearchParams too", () => {
    expect(parseRefundFilterParams({ branch: ["Tilak Road Office", "SB Road Office"] }, BRANCHES).branch).toBe("Tilak Road Office");
    expect(parseRefundFilterParams(new URLSearchParams("branch=SB%20Road%20Office&dateFrom=2026-05-01"), BRANCHES)).toMatchObject({ branch: "SB Road Office", dateFrom: "2026-05-01" });
  });

  it("knows real dates", () => {
    expect(isRealDate("2026-02-28")).toBe(true);
    expect(isRealDate("2024-02-29")).toBe(true);
    expect(isRealDate("2026-02-29")).toBe(false);
    expect(isRealDate("26-02-28")).toBe(false);
  });
});

describe("buildRefundWhere", () => {
  const sqlOf = (params: Parameters<typeof buildRefundWhere>[1]) => new PgDialect().sqlToQuery(buildRefundWhere(ORG, params));

  it("always starts from this organisation", () => {
    const q = sqlOf({});
    expect(q.sql).toContain('"org_id" = $1');
    expect(q.params).toEqual([ORG]);
  });

  it("narrows by branch and the request date range, with every value a parameter", () => {
    const q = sqlOf({ branch: "SB Road Office", dateFrom: "2026-04-01", dateTo: "2026-11-30" });
    expect(q.sql).toContain('"branch" = $2');
    expect(q.sql).toContain('"request_date" >= $3');
    expect(q.sql).toContain('"request_date" <= $4');
    expect(q.params).toEqual([ORG, "SB Road Office", "2026-04-01", "2026-11-30"]);
  });
});
