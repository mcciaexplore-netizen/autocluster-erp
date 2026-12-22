import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APPROVAL_RULES } from "@/lib/org/approval-table";

const file = "2026-12-invoice-cancel-steps.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after the file that gave row 5 its earlier value", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-invoicing-answers.sql"));
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-foundation.sql"));
  });

  it("is one UPDATE of approval row 5 and nothing else, inside one transaction", () => {
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE|INSERT|ALTER)\b/i);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    const updates = code.match(/\bUPDATE\b[\s\S]*?;/g) ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain(`"approval_rules"`);
    expect(updates[0]).toMatch(/WHERE "key" = 'invoice_or_order_cancel'/);
    const set = /\bSET\b([\s\S]*?)\bWHERE\b/.exec(updates[0] ?? "")?.[1] ?? "";
    expect(set).toContain("requested_by");
    expect(set).not.toContain("final_approvers"); // the final cell is read in the WHERE, never written
  });

  it("changes the row only while all three cells hold the earlier values, so an edited row is left alone", () => {
    expect(code).toContain(`AND "requested_by" = ARRAY['level:3', 'level:4', 'level:11']::text[]`);
    expect(code).toContain(`AND "first_approvers" = ARRAY['level:11']::text[]`);
    expect(code).toContain(`AND "final_approvers" = ARRAY['agm', 'md']::text[]`);
  });

  it("sets exactly what the app's own approval table has for row 5", () => {
    const row = APPROVAL_RULES.find((r) => r.key === "invoice_or_order_cancel")!;
    const arr = (a: string[]) => `ARRAY[${a.map((t) => `'${t}'`).join(", ")}]::text[]`;
    expect(code).toContain(`"requested_by" = ${arr(row.requestedBy)}`);
    expect(code).toContain(`"first_approvers" = ${arr(row.first)}`);
    expect(row.requestedBy).toEqual(["level:3", "level:11"]);
    expect(row.first).toEqual(["dept_head+level:11"]);
    expect(row.final).toEqual(["agm", "md"]);
  });
});
