/**
 * The SQL files added while fixing Issues #23 to #35 (db/manual): each only ADDS (ACDRI's rule: database changes add things), is safe to
 * run twice, and is listed once in ORDER.txt. A file already on origin is never edited; a change goes in a new file.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILES = ["2026-12-crm-contact-match.sql", "2026-12-crm-levels-edit.sql"];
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

describe("db/manual/2026-12-crm-levels-edit.sql", () => {
  it("gives crm.edit to authority levels 2, 3 and 11 and to no other role", () => {
    const code = readFileSync("db/manual/2026-12-crm-levels-edit.sql", "utf8");
    expect(code).toMatch(/'crm\.edit'/);
    expect(code).toMatch(/authority_level IN \(2, 3, 11\)/);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toMatch(/ON CONFLICT DO NOTHING/);
  });
});
