import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-purchase-enquiry-files.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after the vendor enquiries it points at", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-purchase-vendor-enquiries.sql"));
  });

  it("only adds one table and its index, in one transaction, and can run twice", () => {
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE|INSERT|ALTER)\b/i);
    expect(code.match(/CREATE TABLE [^(]*/g)).toEqual(['CREATE TABLE IF NOT EXISTS "pur_enquiry_files" ']);
    for (const m of code.match(/CREATE INDEX [^\n]*/g) ?? []) expect(m).toMatch(/IF NOT EXISTS/);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });
});
