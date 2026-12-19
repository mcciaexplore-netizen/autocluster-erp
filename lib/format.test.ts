import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";

describe("dates are shown in India time (issue #40)", () => {
  it("a moment is shown on its day in India: 12:40 am on 20 Dec is 20 Dec, not the 19th", () => {
    // 19 Dec 19:10 UTC is 20 Dec 00:40 in India.
    expect(formatDate("2026-12-19T19:10:00.000Z")).toBe("20 Dec 2026");
    expect(formatDate(new Date("2026-12-19T19:10:00.000Z"))).toBe("20 Dec 2026");
    // The boundary: 18:29:59 UTC is still the 19th in India, 18:30:00 UTC is the 20th.
    expect(formatDate("2026-12-19T18:29:59Z")).toBe("19 Dec 2026");
    expect(formatDate("2026-12-19T18:30:00Z")).toBe("20 Dec 2026");
    // Late evening UTC is the next morning here; early morning UTC is the same day.
    expect(formatDate("2026-03-31T23:00:00Z")).toBe("1 Apr 2026");
    expect(formatDate("2026-12-20T05:00:00Z")).toBe("20 Dec 2026");
    expect(todayInIndia(new Date("2026-12-19T19:10:00Z"))).toBe("2026-12-20");
  });

  it("a plain day stays the day it says, and nothing breaks on empty or odd values", () => {
    expect(formatDate("2026-12-20")).toBe("20 Dec 2026");
    expect(formatDate(null)).toBe("");
    expect(formatDate(undefined)).toBe("");
    expect(formatDate("")).toBe("");
    expect(formatDate(new Date("not a date"))).toBe("");
    expect(formatDate("2026-12-20 not a time")).toBe("20 Dec 2026");
  });

  it("no screen cuts a timestamp's first 10 letters to get a day (that is the day in UTC, a day early until 5:30 am)", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".next") continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/(^|\/)(payadv|hrstudio|approvals|attendance)\//.test(p.replace(/\\/g, "/"))) {
          const src = readFileSync(p, "utf8");
          if (/formatDate\([^()]*\.slice\(0, 10\)\)/.test(src) || /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(src)) hits.push(p.replace(/\\/g, "/"));
        }
      }
    };
    for (const d of ["components", "app", "lib", "db"]) walk(d);
    expect(hits).toEqual([]);
  });
});
