import { describe, expect, it } from "vitest";
import { projectCounterKey, seriesNotices, seriesProblem, seriesSetup, SERIES, type SeriesSettings } from "./numbers";
import { formatQuoteNumber } from "@/lib/quotes/number";

const empty: SeriesSettings = {
  numberPrefix: null, inwardPattern: null, inwardScope: null, inwardReset: null,
  challanOutPattern: null, challanInPattern: null, deliveryPattern: null, challanScope: null, challanReset: null,
};

describe("the numbers Projects hands out", () => {
  it("every one starts empty and says what is missing, so nothing is saved until ACDRI chooses", () => {
    for (const s of SERIES) expect(seriesProblem(empty, s), s).toMatch(/not set up yet/);
    expect(seriesNotices(empty, SERIES)).toHaveLength(4);
    expect(seriesNotices(empty, ["INWARD"])).toHaveLength(1);
  });

  it("asks for how the running number counts once the pattern is written", () => {
    const s = { ...empty, inwardPattern: "{prefix}/{dept}/{mm}{yy}/{seq}" };
    const p = seriesProblem(s, "INWARD");
    expect(p).toBeTruthy();
    expect(p).toContain("Settings > Projects");
    expect(p).not.toContain("Settings > Quotations");
  });

  it("is ready when the pattern, scope and restart are all chosen", () => {
    const s = { ...empty, inwardPattern: "{prefix}/{dept}/{mm}{yy}/{seq}", inwardScope: "DEPARTMENT", inwardReset: "MONTH" };
    expect(seriesProblem(s, "INWARD")).toBeNull();
    expect(seriesProblem(s, "CHALLAN_OUT")).toMatch(/not set up yet/); // the others are separate
  });

  it("the three challan numbers share one scope and one restart, but each has its own pattern", () => {
    const s = { ...empty, challanOutPattern: "{prefix}/CH-O/{fy}/{seq3}", challanInPattern: "{prefix}/CH-I/{fy}/{seq3}", deliveryPattern: "{prefix}/DC/{fy}/{seq3}", challanScope: "INSTITUTE", challanReset: "YEAR" };
    for (const k of ["CHALLAN_OUT", "CHALLAN_IN", "DELIVERY"] as const) expect(seriesProblem(s, k), k).toBeNull();
    expect(seriesSetup(s, "CHALLAN_IN")).toEqual({ pattern: "{prefix}/CH-I/{fy}/{seq3}", scope: "INSTITUTE", reset: "YEAR" });
    expect(seriesProblem(s, "INWARD")).toMatch(/not set up yet/);
  });

  it("refuses a pattern with an unknown token", () => {
    const s = { ...empty, inwardPattern: "{nonsense}/{seq}", inwardScope: "INSTITUTE", inwardReset: "YEAR" };
    expect(seriesProblem(s, "INWARD")).toMatch(/needs a look/);
  });

  it("a month-restart pattern without {mm} or a department scope without {dept} is explained, not silently accepted", () => {
    const noMonth = { ...empty, inwardPattern: "{prefix}/{yy}/{seq}", inwardScope: "INSTITUTE", inwardReset: "MONTH" };
    expect(seriesProblem(noMonth, "INWARD")).toBeTruthy();
    const noDept = { ...empty, inwardPattern: "{prefix}/{mm}{yy}/{seq}", inwardScope: "DEPARTMENT", inwardReset: "MONTH" };
    expect(seriesProblem(noDept, "INWARD")).toBeTruthy();
  });

  it("the inward number looks like ACDRI/ENV/1220/36", () => {
    expect(formatQuoteNumber("{prefix}/{dept}/{mm}{yy}/{seq}", { prefix: "ACDRI", dept: "ENV", date: "2020-12-05", fy: "2020-21", seq: 36 })).toBe("ACDRI/ENV/1220/36");
  });

  it("each series counts on its own, and a new month, year or department starts again", () => {
    const k = (s: Parameters<typeof projectCounterKey>[0], scope: "INSTITUTE" | "DEPARTMENT", reset: "MONTH" | "YEAR", dept: string, date: string) => projectCounterKey(s, scope, reset, dept, date, "2026-27");
    expect(k("INWARD", "DEPARTMENT", "MONTH", "ENV", "2026-12-05")).not.toBe(k("INWARD", "DEPARTMENT", "MONTH", "MEC", "2026-12-05"));
    expect(k("INWARD", "DEPARTMENT", "MONTH", "ENV", "2026-12-05")).not.toBe(k("INWARD", "DEPARTMENT", "MONTH", "ENV", "2027-01-05"));
    expect(k("INWARD", "INSTITUTE", "MONTH", "ENV", "2026-12-05")).toBe(k("INWARD", "INSTITUTE", "MONTH", "MEC", "2026-12-28"));
    expect(k("INWARD", "INSTITUTE", "YEAR", "ENV", "2026-12-05")).toBe(k("INWARD", "INSTITUTE", "YEAR", "ENV", "2027-02-05"));
    expect(k("INWARD", "INSTITUTE", "YEAR", "ENV", "2026-12-05")).not.toBe(k("CHALLAN_OUT", "INSTITUTE", "YEAR", "ENV", "2026-12-05"));
  });
});
