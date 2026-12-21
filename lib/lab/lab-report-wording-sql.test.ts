/**
 * db/manual/2026-12-lab-report-wording.sql (Issue #52, follow-up): fills four report texts of Settings > Lab work with ACDRI's wording, each
 * only while it is still empty. It adds nothing and removes nothing, is the last file of ORDER.txt, and changes no file already on origin.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("db/manual/2026-12-lab-report-wording.sql", "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-lab-report-wording.sql", () => {
  it("is listed in ORDER.txt once, last, after the file that adds the columns", () => {
    expect(order.filter((f) => f === "2026-12-lab-report-wording.sql")).toHaveLength(1);
    expect(order[order.length - 1]).toBe("2026-12-lab-report-wording.sql");
    expect(order.indexOf("2026-12-lab-report-wording.sql")).toBeGreaterThan(order.indexOf("2026-12-lab-report-formats.sql"));
  });

  it("only UPDATEs the four report texts of the one settings row, in one transaction: no DROP, DELETE, TRUNCATE, INSERT, ALTER or CREATE", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bINSERT\b/i, /\bALTER\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    const updates = code.match(/UPDATE "lab_settings"[^;]*;/g) ?? [];
    expect(updates.map((u) => u.match(/SET "(\w+)"/)![1])).toEqual(["report_disclaimer", "report_keeping_text", "report_sample_condition", "report_trf_date_label"]);
  });

  it("each UPDATE changes its column only while that column is empty, so an admin's text is never replaced", () => {
    for (const u of code.match(/UPDATE "lab_settings"[^;]*;/g) ?? []) {
      const column = u.match(/SET "(\w+)"/)![1];
      expect(u, column).toContain(`WHERE "id" = 1 AND coalesce(btrim("${column}"), '') = ''`);
      // Only the column and its updated_at are set, nothing else.
      expect(u.match(/"(\w+)" = /g), column).toEqual([`"${column}" = `, '"updated_at" = ', '"id" = ']);
    }
  });

  it("the sample-keeping paragraph carries the bold marks of the sample and no {months}: its wording is printed as written", () => {
    const keeping = (code.match(/SET "report_keeping_text" = '([^']*)'/) ?? [])[1] ?? "";
    expect(keeping).toContain("**one month**");
    expect(keeping).toContain("**three years**");
    expect(keeping).not.toContain("{months}");
    expect(keeping.match(/\*\*/g)).toHaveLength(4);
  });
});
