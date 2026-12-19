/**
 * The SQL files added while fixing Issues #23 to #35 (db/manual): each only ADDS (ACDRI's rule: database changes add things), is safe to
 * run twice, and is listed once in ORDER.txt. A file already on origin is never edited; a change goes in a new file.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILES = ["2026-12-crm-contact-match.sql", "2026-12-crm-levels-edit.sql", "2026-12-quote-revision-email-file.sql"];
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe.each(FILES)("db/manual/%s", (file) => {
  const sql = readFileSync(`db/manual/${file}`, "utf8");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");

  it("is listed in ORDER.txt, once", () => {
    expect(order.filter((f) => f === file)).toHaveLength(1);
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice, and is one transaction that starts with a comment saying what it is", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(sql.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });
});

describe("db/manual/2026-12-crm-contact-match.sql", () => {
  it("adds the possible_match_of column to crm_contacts and nothing else", () => {
    const code = readFileSync("db/manual/2026-12-crm-contact-match.sql", "utf8");
    expect(code).toMatch(/ALTER TABLE "crm_contacts" ADD COLUMN IF NOT EXISTS "possible_match_of" uuid/);
    expect(code.match(/ALTER TABLE/g)).toHaveLength(1);
  });
});

describe("db/manual/2026-12-quote-revision-email-file.sql (Issue #32)", () => {
  it("adds the email_file_id column to quote_revisions, pointing at files, and nothing else", () => {
    const code = readFileSync("db/manual/2026-12-quote-revision-email-file.sql", "utf8");
    expect(code).toMatch(/ALTER TABLE "quote_revisions" ADD COLUMN IF NOT EXISTS "email_file_id" uuid REFERENCES "files"\("id"\) ON DELETE SET NULL/);
    expect(code.match(/ALTER TABLE/g)).toHaveLength(1);
  });
});

describe("db/manual/2026-12-org-hr-admin-head.sql (Issue #31)", () => {
  const file = "2026-12-org-hr-admin-head.sql";
  const sql = readFileSync(`db/manual/${file}`, "utf8");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("is listed in ORDER.txt once, after the foundation file, and is one transaction that starts with a comment", () => {
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-foundation.sql"));
    expect(sql.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("is the one data change among these files: it moves only rows 18, 20 and 21 of the approval table, and only a cell that still has the seeded value", () => {
    expect(code.match(/UPDATE\s+"approval_rules"/g)).toHaveLength(2);
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE|INSERT|ALTER|CREATE)\b/i);
    expect(code).toMatch(/"key" = 'training_program' AND "final_approvers" = ARRAY\['dept_head'\]::text\[\]/);
    expect(code).toMatch(/"key" IN \('incubation_extension', 'rent_electricity_rate'\) AND "first_approvers" = ARRAY\['dept_head'\]::text\[\]/);
    expect(code.match(/ARRAY\['hr_admin_head'\]::text\[\]/g)).toHaveLength(2);
  });

  it("names nobody: the person is chosen in Settings, so no name, e-mail or id is in the file", () => {
    expect(sql).not.toMatch(/@|uuid|app_users|org_leaders/i);
  });
});

describe("db/manual/2026-12-crm-levels-edit.sql", () => {
  it("gives crm.edit to authority levels 2, 3 and 11 and to no other role", () => {
    const code = readFileSync("db/manual/2026-12-crm-levels-edit.sql", "utf8");
    expect(code).toMatch(/'crm\.edit'/);
    expect(code).toMatch(/authority_level IN \(2, 3, 11\)/);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toMatch(/ON CONFLICT DO NOTHING/);
  });
});

describe("db/manual/2026-12-crm-delete-permission.sql (Issue #24)", () => {
  const sql = readFileSync("db/manual/2026-12-crm-delete-permission.sql", "utf8");
  // The permission's own name has "delete" in it, so look at the statements with the quoted names taken out.
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/'[^']*'/g, "''");

  it("is listed in ORDER.txt once, and is one transaction that starts with a comment", () => {
    expect(order.filter((f) => f === "2026-12-crm-delete-permission.sql")).toHaveLength(1);
    expect(sql.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("gives crm.delete to the Admin role only, takes nothing from anyone, and is safe to run twice", () => {
    expect(sql).toMatch(/'crm\.delete'/);
    expect(sql).toMatch(/r\.name = 'Admin'/);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toMatch(/ON CONFLICT DO NOTHING/);
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i]) expect(code).not.toMatch(bad);
  });
});
