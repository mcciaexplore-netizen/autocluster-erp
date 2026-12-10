import { PgDialect } from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

// The scope helper only needs `paCan` from the context module; the real one pulls in the sign-in and database layers.
vi.mock("@/lib/payadv/context", () => ({ paCan: (ctx: { perms: ReadonlySet<string> }, perm: string | string[]) => (Array.isArray(perm) ? perm : [perm]).some((p) => ctx.perms.has(p)) }));
vi.mock("@/db", () => ({ db: {} }));

import {
  buildFinanceExportOrderBy,
  buildFinanceExportWhere,
  buildFinanceFilters,
  buildFinanceListWhere,
  buildFinanceOrderBy,
  defaultPaymentModeForPerms,
  financeTabLabel,
  financeTabs,
  needsPayableCondition,
  parseFinanceQuery,
  searchParamsRecordToURLSearchParams,
} from "./filters";

const dialect = new PgDialect();
const render = (q: SQL | undefined) => (q ? dialect.sqlToQuery(q) : { sql: "", params: [] as unknown[] });
const text = (q: SQL | undefined) => render(q).sql.replace(/\s+/g, " ");

const ctxOf = (perms: string[], extra: Record<string, unknown> = {}) =>
  ({
    org: { id: "org-1" },
    user: { email: "Person@Example.org" },
    member: { id: "member-1", authorityId: null },
    perms: new Set(perms),
    scopes: { branches: [], departments: [] },
    ...extra,
  }) as never;

describe("parseFinanceQuery", () => {
  it("opens on Waiting on Authority, page 1, with no filters", () => {
    const q = parseFinanceQuery({});
    expect(q.tab).toBe("waiting_authority");
    expect(q.page).toBe(1);
    expect(q.needsPayable).toBe(false);
    expect(q.filters.paymentMode).toBeUndefined();
  });

  it("reads a fixed tab, an approval-level tab, and falls back for anything else", () => {
    expect(parseFinanceQuery({ tab: "verified_ready_payment" }).tab).toBe("verified_ready_payment");
    expect(parseFinanceQuery({ tab: "approval_2" }).tab).toBe("approval_2");
    expect(parseFinanceQuery({ tab: "approval_x" }).tab).toBe("waiting_authority");
    expect(parseFinanceQuery({ tab: "advance_payment" }).tab).toBe("waiting_authority");
  });

  it("applies the default payment mode only when the address never mentioned it", () => {
    expect(parseFinanceQuery({}, "NEFT").filters.paymentMode).toBe("NEFT");
    expect(parseFinanceQuery({ paymentMode: "" }, "NEFT").filters.paymentMode).toBe("");
    expect(parseFinanceQuery({ paymentMode: "CASH" }, "NEFT").filters.paymentMode).toBe("CASH");
    expect(parseFinanceQuery(new URLSearchParams("paymentMode="), "CASH").filters.paymentMode).toBe("");
  });

  it("keeps 'needs payable calculation' to the Verified tab and reads page numbers safely", () => {
    expect(parseFinanceQuery({ tab: "verified_ready_payment", needsPayable: "1" }).needsPayable).toBe(true);
    expect(parseFinanceQuery({ tab: "received_in_process", needsPayable: "1" }).needsPayable).toBe(false);
    expect(parseFinanceQuery({ page: "3" }).page).toBe(3);
    expect(parseFinanceQuery({ page: "-4" }).page).toBe(1);
    expect(parseFinanceQuery({ page: "abc" }).page).toBe(1);
  });

  it("reads the same from a page's search params object and from URLSearchParams", () => {
    const record = { tab: ["all", "ignored"], q: "bill-9", payee: undefined };
    expect(searchParamsRecordToURLSearchParams(record).toString()).toBe("tab=all&q=bill-9");
    expect(parseFinanceQuery(record).filters.q).toBe("bill-9");
    expect(parseFinanceQuery(new URLSearchParams("tab=all&q=bill-9")).filters.q).toBe("bill-9");
  });
});

describe("defaultPaymentModeForPerms", () => {
  it("opens NEFT-only payers on NEFT, Cash-only payers on Cash, everyone else on all", () => {
    expect(defaultPaymentModeForPerms(new Set(["finance.pay_neft"]))).toBe("NEFT");
    expect(defaultPaymentModeForPerms(new Set(["finance.pay_cash"]))).toBe("CASH");
    expect(defaultPaymentModeForPerms(new Set(["finance.pay_neft", "finance.pay_cash"]))).toBeUndefined();
    expect(defaultPaymentModeForPerms(new Set(["finance.view"]))).toBeUndefined();
  });
});

describe("buildFinanceFilters", () => {
  it("is nothing when no filter is set", () => {
    expect(buildFinanceFilters({})).toBeUndefined();
    expect(buildFinanceFilters({ paymentMode: "", status: "nonsense" })).toBeUndefined();
  });

  it("filters by status, payment mode and the form-date range", () => {
    const q = render(buildFinanceFilters({ status: "SENT_BACK", paymentMode: "CASH", dateFrom: "2026-04-01", dateTo: "2026-04-30" }));
    expect(q.sql).toContain('"pa_requests"."status" = $1');
    expect(q.sql).toContain('"pa_requests"."payment_mode" = $');
    expect(q.sql).toContain('"pa_requests"."form_date" >= $');
    expect(q.sql).toContain('"pa_requests"."form_date" <= $');
    expect(q.params).toEqual(expect.arrayContaining(["SENT_BACK", "CASH", "2026-04-01", "2026-04-30"]));
  });

  it("searches serial number, bill number and the submitter (not the payee, not the voucher number), with the term as typed", () => {
    const q = render(buildFinanceFilters({ q: "50%_off" }));
    for (const column of ["serial_no", "bill_no", "submitted_by_name", "submitted_by_email"]) expect(q.sql).toContain(`"pa_requests"."${column}" ilike`);
    expect(q.sql).not.toContain('"payee_name"');
    expect(q.sql).not.toContain('"cash_voucher_no"');
    // the original's buildAdviceWhere binds `%term%` unescaped
    expect(q.params).toEqual(Array(4).fill("%50%_off%"));
  });

  it("matches payee and department by contains", () => {
    const q = render(buildFinanceFilters({ payee: "Acme", department: "Acc" }));
    expect(q.sql).toContain('"pa_requests"."payee_name" ilike');
    expect(q.sql).toContain('"pa_requests"."submitted_by_department" ilike');
  });
});

describe("buildFinanceListWhere (the one condition of the table, the counts and the export)", () => {
  it("always starts with the person's own organisation", () => {
    const q = render(buildFinanceListWhere(ctxOf(["finance.view"]), { tab: "all", filters: {}, needsPayable: false }));
    expect(q.sql).toContain('"pa_requests"."org_id" = $1');
    expect(q.params[0]).toBe("org-1");
  });

  it("a person without finance.view is limited to their own submissions inside the organisation", () => {
    const q = render(buildFinanceListWhere(ctxOf(["view.own"]), { tab: "all", filters: {}, needsPayable: false }));
    expect(q.sql).toContain('lower("pa_requests"."submitted_by_email")');
    expect(q.params).toEqual(expect.arrayContaining(["org-1", "person@example.org", "member-1"]));
  });

  it("adds the tab's stage condition, and leaves it out for the All tab and for tab counts", () => {
    const base = { filters: {}, needsPayable: false };
    expect(text(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, tab: "sent_back" }))).toContain("status");
    const withTab = render(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, tab: "verified_ready_payment" })).sql;
    const without = render(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, tab: "verified_ready_payment" }, { withTab: false })).sql;
    expect(withTab).toContain("total_paid");
    expect(without).not.toContain("total_paid");
    expect(render(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, tab: "all" })).sql).toBe(without);
  });

  it("'needs payable' adds the NEFT-without-payable / Cash-without-bill-passed-for rule only when asked", () => {
    const base = { filters: {}, tab: "verified_ready_payment" as const };
    const on = text(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, needsPayable: true }));
    const off = text(buildFinanceListWhere(ctxOf(["finance.view"]), { ...base, needsPayable: false }));
    expect(on).toContain('"payable_amount" is null');
    expect(on).toContain('"bill_passed_for" is null');
    expect(off).not.toContain('"payable_amount" is null');
    expect(text(needsPayableCondition())).toContain('"pa_requests"."payment_mode" = $');
  });
});

describe("buildFinanceOrderBy", () => {
  const order = (tab: Parameters<typeof buildFinanceOrderBy>[0], sort?: string, dir?: string) =>
    buildFinanceOrderBy(tab, sort, dir)
      .map((o) => dialect.sqlToQuery(sql`${o}`).sql.replace(/\s+/g, " "))
      .join(" | ");

  it("keeps NEFT and Cash apart first, then the chosen column, then newest first", () => {
    const text = order("all", "amount", "asc");
    expect(text).toMatch(/^case when .*'CASH' then 2 else 1 end asc \| "pa_requests"."amount" asc \| "pa_requests"."created_at" desc$/);
  });

  it("defaults to newest first, and the oldest first on Sent Back and Rejected", () => {
    expect(order("all")).toContain('"pa_requests"."created_at" desc | "pa_requests"."created_at" desc');
    expect(order("sent_back")).toContain('"pa_requests"."sent_back_at" asc');
    expect(order("rejected")).toContain('"pa_requests"."rejected_at" asc');
    // an explicit column always wins
    expect(order("sent_back", "amount", "desc")).toContain('"pa_requests"."amount" desc');
  });

  it("sorts by the number the row shows (the voucher number for Cash)", () => {
    expect(order("all", "serialNo", "asc")).toContain("coalesce");
  });

  it("ignores a column that is not sortable", () => {
    expect(order("all", "password", "asc")).not.toContain("password");
  });
});

describe("the Excel export's condition and order (the original's export route)", () => {
  it("is the organisation's scope plus the filter boxes, and never the tab", () => {
    const q = render(buildFinanceExportWhere(ctxOf(["finance.view"]), { paymentMode: "CASH", status: "SENT_BACK" }));
    expect(q.sql).toContain('"pa_requests"."org_id" = $1');
    expect(q.params[0]).toBe("org-1");
    expect(q.params).toEqual(expect.arrayContaining(["CASH", "SENT_BACK"]));
    expect(q.sql).not.toContain("total_paid");
  });

  it("orders by the chosen column only, otherwise newest first", () => {
    const text = (sort?: string, dir?: string) => dialect.sqlToQuery(sql`${buildFinanceExportOrderBy(sort, dir)}`).sql.replace(/\s+/g, " ");
    expect(text()).toBe('"pa_requests"."created_at" desc');
    expect(text("amount", "asc")).toBe('"pa_requests"."amount" asc');
    expect(text("amount")).toBe('"pa_requests"."amount" desc');
    expect(text("stageAge", "asc")).toBe('"pa_requests"."created_at" asc');
    expect(text("password")).toBe('"pa_requests"."created_at" desc');
  });
});

describe("tabs", () => {
  it("lists the original tabs in order, with one 'Waiting on level N' per approval level in flight after Waiting on Authority", () => {
    expect(financeTabs(0)).toEqual(["waiting_authority", "awaiting_finance", "received_in_process", "verified_ready_payment", "partial_payment_done", "fully_payment_settled", "payment_done", "sent_back", "rejected", "all"]);
    expect(financeTabs(2).slice(0, 4)).toEqual(["waiting_authority", "approval_1", "approval_2", "awaiting_finance"]);
  });

  it("names them as the original did", () => {
    expect(financeTabLabel("payment_done")).toBe("Payment Done (Cash)");
    expect(financeTabLabel("verified_ready_payment")).toBe("Verified - Ready for Payment");
    expect(financeTabLabel("approval_3")).toBe("Waiting on level 3");
    expect(financeTabLabel("all")).toBe("All");
  });
});
