/** db/manual/2026-12-maintenance-warn-default.sql (issue #67): what it may and may not do, read from the text. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = readFileSync("db/manual/2026-12-maintenance-warn-default.sql", "utf8");
const code = text.replace(/--.*$/gm, "");

describe("the Maintenance Warn-default SQL file", () => {
  it("is listed once in ORDER.txt, after the files it follows (later files may follow it)", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split(/\r?\n/).filter(Boolean);
    expect(order.filter((f) => f === "2026-12-maintenance-warn-default.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-maintenance-warn-default.sql")).toBeGreaterThan(order.indexOf("2026-12-maintenance-module.sql"));
    expect(order.indexOf("2026-12-maintenance-warn-default.sql")).toBeGreaterThan(order.indexOf("2026-12-maintenance-answers.sql"));
  });

  it("changes the column default to WARN and updates one row, only where it is Off and nobody has saved the settings", () => {
    expect(code).toMatch(/ALTER TABLE "mnt_settings" ALTER COLUMN "hard_block_policy" SET DEFAULT 'WARN';/);
    expect(code.match(/UPDATE /g)).toHaveLength(1);
    expect(code).toMatch(/UPDATE "mnt_settings"\s+SET "hard_block_policy" = 'WARN'\s+WHERE "id" = 1\s+AND "hard_block_policy" = 'OFF'\s+AND NOT EXISTS \(SELECT 1 FROM "mnt_history" WHERE "entity_kind" = 'settings'\);/);
    expect(code).not.toMatch(/updated_at/);
  });

  it("deletes nothing, inserts nothing, and is one transaction", () => {
    expect(code).not.toMatch(/DELETE|DROP|TRUNCATE|INSERT/i);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });
});
