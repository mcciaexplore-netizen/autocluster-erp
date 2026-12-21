import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-purchase-preferred-vendors.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after the Purchase answers file it follows", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-purchase-answers.sql"));
  });

  it("only adds one table and its index, safely, inside one transaction", () => {
    expect(code).not.toMatch(/\b(DROP|TRUNCATE|INSERT)\b|\bDELETE\s+FROM\b|\bUPDATE\s+"/i); // (ON DELETE CASCADE is a foreign key, not a delete)
    expect(code).not.toMatch(/ALTER\s|RENAME/i);
    expect(code.match(/CREATE TABLE /g)).toHaveLength(1);
    expect(code.match(/CREATE TABLE IF NOT EXISTS "pur_request_vendors"/g)).toHaveLength(1);
    expect(code.match(/CREATE INDEX /g)?.length).toBe(code.match(/CREATE INDEX IF NOT EXISTS /g)?.length);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("a request's vendors go with it, and a named vendor cannot be deleted", () => {
    expect(code).toMatch(/"request_id" uuid NOT NULL CONSTRAINT "[a-z_]+" REFERENCES "pur_requests"\("id"\) ON DELETE CASCADE/);
    expect(code).toMatch(/"vendor_id" uuid NOT NULL CONSTRAINT "[a-z_]+" REFERENCES "vendors"\("id"\) ON DELETE RESTRICT/);
    expect(code).toContain('PRIMARY KEY("request_id","vendor_id")');
  });
});
