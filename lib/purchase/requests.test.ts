import { describe, expect, it } from "vitest";
import { bandFor, bandRange, bandsProblem, cleanRequestInput, emptyRequestInput, readyToAsk, type RequestInput } from "./requests";
import { counterKeyFor, formatNumber, numberProblem, seriesPatternProblem } from "./numbers";
import { mayViewRequest, requestScopeOf, deptRefusal } from "./access";
import { buildGrants } from "@/lib/auth/can";

const base = (over: Partial<RequestInput> = {}): Partial<RequestInput> => ({
  ...emptyRequestInput(),
  deptCode: "ENV",
  title: "Demo gauge blocks",
  reason: "The old set is worn.",
  lines: [{ itemId: null, description: "Demo gauge block set", quantity: "2", unit: "set" }],
  ...over,
});

describe("cleanRequestInput", () => {
  it("accepts a plain request and turns the amount into paise", () => {
    const v = cleanRequestInput(base({ estimated: "25,000.50", requiredBy: "2027-01-15", urgency: "URGENT", link: " PRJ-1 " }));
    expect(v).toMatchObject({ deptCode: "ENV", title: "Demo gauge blocks", urgency: "URGENT", requiredBy: "2027-01-15", estimatedPaise: 2500050, link: "PRJ-1" });
    expect(v.lines).toEqual([{ itemId: null, description: "Demo gauge block set", quantity: "2", unit: "set" }]);
  });

  it("says what is wrong in plain words", () => {
    const bad = (over: Partial<RequestInput>, re: RegExp) => expect(() => cleanRequestInput(base(over))).toThrow(re);
    bad({ deptCode: "" }, /choose the department/);
    bad({ title: "ab" }, /few words/);
    bad({ urgency: "SOON" }, /Normal or Urgent/);
    bad({ requiredBy: "15 Jan" }, /needed by/);
    bad({ estimated: "lots" }, /in rupees/);
    bad({ estimated: "-5" }, /in rupees/);
    bad({ lines: [{ itemId: null, description: "", quantity: "3", unit: "" }, { itemId: null, description: "x", quantity: "", unit: "" }] }, /line 1|line 2/);
    bad({ lines: [{ itemId: null, description: "Thing", quantity: "0", unit: "" }] }, /more than 0/);
    bad({ lines: [{ itemId: null, description: "Thing", quantity: "1.2345", unit: "" }] }, /quantity on line 1/);
  });

  it("limits every text, the lines and the files", () => {
    expect(() => cleanRequestInput(base({ title: "t".repeat(201) }))).toThrow(/under/);
    expect(() => cleanRequestInput(base({ reason: "r".repeat(1001) }))).toThrow(/under/);
    expect(() => cleanRequestInput(base({ lines: Array.from({ length: 201 }, () => ({ itemId: null, description: "x", quantity: "1", unit: "" })) }))).toThrow(/up to 200 lines/);
    expect(() => cleanRequestInput(base({ fileIds: Array.from({ length: 11 }, (_, i) => `f${i}`) }))).toThrow(/up to 10 files/);
  });

  it("keeps the preferred vendors once each, and allows up to 10 (MOM)", () => {
    expect(cleanRequestInput(base({})).vendorIds).toEqual([]);
    expect(cleanRequestInput(base({ vendorIds: ["a", " a ", "b", ""] })).vendorIds).toEqual(["a", "b"]);
    expect(cleanRequestInput(base({ vendorIds: Array.from({ length: 10 }, (_, i) => `v${i}`) })).vendorIds).toHaveLength(10);
    expect(() => cleanRequestInput(base({ vendorIds: Array.from({ length: 11 }, (_, i) => `v${i}`) }))).toThrow(/up to 10 preferred vendors/);
  });

  it("drops empty lines and repeated file ids", () => {
    const v = cleanRequestInput(base({ lines: [{ itemId: null, description: "", quantity: "", unit: "" }, { itemId: null, description: "Real", quantity: "1", unit: "" }], fileIds: ["a", "a", "b"] }));
    expect(v.lines).toHaveLength(1);
    expect(v.fileIds).toEqual(["a", "b"]);
  });
});

describe("readyToAsk", () => {
  it("needs lines, an estimate and a reason", () => {
    const ok = { lines: [{ itemId: null, description: "x", quantity: "1", unit: "" }], estimatedPaise: 100, reason: "Needed for work." };
    expect(readyToAsk(ok)).toBeNull();
    expect(readyToAsk({ ...ok, lines: [] })).toMatch(/at least one line/);
    expect(readyToAsk({ ...ok, estimatedPaise: 0 })).toMatch(/estimated amount/);
    expect(readyToAsk({ ...ok, reason: "no" })).toMatch(/why/);
  });
});

describe("bands", () => {
  const bands = [
    { id: "a", amountFromPaise: 0, amountToPaise: 100_000_00, method: "M1", signatories: "S1" },
    { id: "b", amountFromPaise: 100_000_00, amountToPaise: 500_000_00, method: "M2", signatories: "S2" },
    { id: "c", amountFromPaise: 500_000_00, amountToPaise: null, method: "M3", signatories: "S3" },
  ];
  it("finds the band an amount falls in (the lower amount is included, the upper is not)", () => {
    expect(bandFor(bands, 0)?.id).toBe("a");
    expect(bandFor(bands, 99_999_99)?.id).toBe("a");
    expect(bandFor(bands, 100_000_00)?.id).toBe("b");
    expect(bandFor(bands, 500_000_00)?.id).toBe("c");
    expect(bandFor(bands, 9_000_000_00)?.id).toBe("c");
    expect(bandFor([], 100)).toBeNull();
  });
  it("describes a band's range", () => {
    const m = (p: number) => `Rs ${p / 100}`;
    expect(bandRange(bands[0], m)).toBe("Below Rs 100000");
    expect(bandRange(bands[1], m)).toBe("Rs 100000 up to Rs 500000");
    expect(bandRange(bands[2], m)).toBe("Rs 500000 and above");
  });
  it("refuses overlapping or backwards bands", () => {
    expect(bandsProblem(bands)).toBeNull();
    expect(bandsProblem([{ amountFromPaise: 0, amountToPaise: 500 }, { amountFromPaise: 400, amountToPaise: null }])).toMatch(/overlap/);
    expect(bandsProblem([{ amountFromPaise: 0, amountToPaise: null }, { amountFromPaise: 400, amountToPaise: null }])).toMatch(/overlap/);
    expect(bandsProblem([{ amountFromPaise: 500, amountToPaise: 500 }])).toMatch(/more than the lower/);
    expect(bandsProblem([])).toBeNull();
  });
});

describe("numbers", () => {
  it("is blocked, with a plain notice, until the pattern, scope and restart are set", () => {
    expect(numberProblem("REQUEST", { prefix: null, pattern: null, scope: null, reset: null })).toMatch(/not set up yet.*Settings > Purchase/);
    expect(numberProblem("PO", { prefix: "X", pattern: "{prefix}/{fy}/{seq4}", scope: null, reset: null })).toMatch(/Settings > Purchase/);
    expect(numberProblem("PO", { prefix: "X", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" })).toBeNull();
    expect(numberProblem("PO", { prefix: "X", pattern: "{nope}", scope: "INSTITUTE", reset: "YEAR" })).toMatch(/needs a look/);
  });
  it("makes the number and the counter", () => {
    expect(seriesPatternProblem("{prefix}/{fy}/{seq4}")).toBeNull();
    expect(formatNumber("{prefix}/{fy}/{seq4}", { prefix: "PR", dept: "ENV", date: "2026-12-21", fy: "2026-27", seq: 7 })).toBe("PR/2026-27/0007");
    expect(counterKeyFor("REQUEST", "INSTITUTE", "YEAR", "ENV", "2026-12-21", "2026-27")).toBe("REQUEST|2026-27|ALL");
    expect(counterKeyFor("REQUEST", "DEPARTMENT", "MONTH", "ENV", "2026-12-21", "2026-27")).toBe("REQUEST|2026-12|ENV");
  });
});

describe("who sees which request", () => {
  const who = (perms: string[], depts: string[] | "all" = "all") => ({ id: "u1", grants: buildGrants([{ scopeOwnDepartments: depts !== "all", permissions: perms }], { allDepartments: depts === "all", departments: depts === "all" ? [] : depts }) });
  it("the Purchase team and view-only holders see every request; a HOD sees their own departments and their own", () => {
    expect(requestScopeOf(who(["purchase.view", "purchase.quotes"]))).toEqual({ all: true });
    expect(requestScopeOf(who(["purchase.view"]))).toEqual({ all: true });
    expect(requestScopeOf(who([]))).toBeNull();
    const hod = requestScopeOf(who(["purchase.view", "purchase.request"], ["ENV"]));
    expect(hod).toEqual({ all: false, userId: "u1", depts: ["ENV"] });
    expect(mayViewRequest(hod, { deptCode: "ENV", requestedBy: "x" })).toBe(true);
    expect(mayViewRequest(hod, { deptCode: "PPF", requestedBy: "u1" })).toBe(true);
    expect(mayViewRequest(hod, { deptCode: "PPF", requestedBy: "x" })).toBe(false);
    expect(mayViewRequest(null, { deptCode: "ENV", requestedBy: "u1" })).toBe(false);
  });
  it("refuses a department that is not theirs in plain words", () => {
    const hod = who(["purchase.view", "purchase.request"], ["ENV"]);
    expect(deptRefusal(hod, "ENV")).toBeNull();
    expect(deptRefusal(hod, "PPF")).toMatch(/own departments/);
    expect(deptRefusal(who(["purchase.view"]), "ENV")).toMatch(/permission/);
  });
});
