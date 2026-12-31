/**
 * wipe() empties every table, so it first asks the database what it is called and refuses a database that has no "test" in its name unless the name was
 * typed to confirm (npm run db:reset asks for it). These tests use a fake database that only records what it is asked: nothing here connects to anything.
 */
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

// scripts/demo-data.ts reads .env.local when it is loaded; a unit test must not.
vi.mock("dotenv", () => ({ config: () => ({}), default: { config: () => ({}) } }));

import type { DB } from "@/db/client";
import { wipe } from "@/scripts/demo-data";
import { assertWipeAllowed, currentDatabaseName, wipeRefusal } from "@/scripts/wipe-guard";

/** A database that says what it is called and remembers every other statement it was asked to run. */
function fakeDb(name: string | null) {
  const dialect = new PgDialect();
  const ran: string[] = [];
  const db = {
    async execute(query: SQL) {
      const text = dialect.sqlToQuery(query).sql;
      if (/current_database\(\)/.test(text)) return { rows: name === null ? [] : [{ name }] };
      ran.push(text);
      return { rows: [] };
    },
  } as unknown as DB;
  return { db, ran };
}

describe("wipeRefusal: which databases may be wiped", () => {
  it("lets a database with test in its name be wiped, in any capitals, with nothing typed", () => {
    for (const name of ["acdri_test", "acdri_test_venues", "TEST", "my-Test-db", "testing"]) expect(wipeRefusal(name), name).toBeNull();
  });

  it("refuses any other database unless its exact name was typed", () => {
    expect(wipeRefusal("erp_demo")).toMatch(/does not have "test" in its name/);
    expect(wipeRefusal("erp_demo", "")).toMatch(/was not typed/);
    expect(wipeRefusal("erp_demo", null)).toMatch(/was not typed/);
    expect(wipeRefusal("erp_demo", "RESET")).toMatch(/You typed "RESET", which is not its name/);
    expect(wipeRefusal("erp_demo", "erp_demo ")).not.toBeNull();
    expect(wipeRefusal("erp_demo", "ERP_DEMO")).not.toBeNull();
    expect(wipeRefusal("erp_demo", "erp_demo")).toBeNull();
  });

  it("refuses when the name cannot be read, even if something was typed", () => {
    for (const name of [null, undefined, "", "   "]) {
      expect(wipeRefusal(name), String(name)).toMatch(/could not be read/);
      expect(wipeRefusal(name, "anything"), String(name)).toMatch(/could not be read/);
    }
  });

  it("the message says what to do instead", () => {
    expect(wipeRefusal("erp_demo")).toMatch(/npm run db:reset/);
  });
});

describe("assertWipeAllowed reads the name from the database itself", () => {
  it("reads the name the connection is on", async () => {
    expect(await currentDatabaseName(fakeDb("erp_demo").db)).toBe("erp_demo");
    expect(await currentDatabaseName(fakeDb(null).db)).toBe("");
  });

  it("passes for a test database and for a typed name, and throws otherwise", async () => {
    await expect(assertWipeAllowed(fakeDb("acdri_test_x").db)).resolves.toBeUndefined();
    await expect(assertWipeAllowed(fakeDb("erp_demo").db, "erp_demo")).resolves.toBeUndefined();
    await expect(assertWipeAllowed(fakeDb("erp_demo").db)).rejects.toThrow(/Refused/);
    await expect(assertWipeAllowed(fakeDb("erp_demo").db, "erp_other")).rejects.toThrow(/Refused/);
    await expect(assertWipeAllowed(fakeDb(null).db, "erp_demo")).rejects.toThrow(/could not be read/);
  });
});

describe("wipe()", () => {
  it("deletes nothing at all from a database that was not named: it refuses before the first statement", async () => {
    const { db, ran } = fakeDb("erp_demo");
    await expect(wipe(db)).rejects.toThrow(/Refused/);
    await expect(wipe(db, "RESET")).rejects.toThrow(/Refused/);
    await expect(wipe(db, "erp_other")).rejects.toThrow(/Refused/);
    expect(ran).toEqual([]);
  });

  it("deletes nothing when the database name cannot be read", async () => {
    const { db, ran } = fakeDb(null);
    await expect(wipe(db, "erp_demo")).rejects.toThrow(/could not be read/);
    expect(ran).toEqual([]);
  });

  it("empties the tables of a test database without anything typed", async () => {
    const { db, ran } = fakeDb("acdri_test_wipeguard");
    await wipe(db);
    expect(ran.length).toBeGreaterThan(3);
    expect(ran.every((t) => /^truncate /i.test(t))).toBe(true);
  });

  it("empties the tables of any other database once its exact name is typed", async () => {
    const { db, ran } = fakeDb("erp_demo");
    await wipe(db, "erp_demo");
    expect(ran.length).toBeGreaterThan(3);
  });
});
