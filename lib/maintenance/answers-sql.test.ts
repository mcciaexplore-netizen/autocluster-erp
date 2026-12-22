import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-maintenance-answers.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after the Maintenance permissions it follows", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-maintenance-permissions.sql"));
  });

  it("only adds: one grant of maintenance.equipment to Level 5, safe to run twice, in one transaction", () => {
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE|ALTER)\b/i);
    const inserts = code.match(/INSERT INTO[\s\S]*?;/g) ?? [];
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain(`'maintenance.equipment'`);
    expect(inserts[0]).toMatch(/authority_level = 5/);
    expect(inserts[0]).toContain("ON CONFLICT DO NOTHING");
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });
});
