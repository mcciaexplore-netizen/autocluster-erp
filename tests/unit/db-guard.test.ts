/**
 * Issue #119: the database tests drop and rebuild the database their address names, so the address is checked first. These tests prove the
 * check (which names pass, which are refused) and that the set-up file refuses BEFORE it connects to anything or drops anything.
 * No database is used: the pg client and the child process are replaced by recorders.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertTestDatabase, testDatabaseProblem } from "../db-guard";

const local = (name: string, host = "localhost") => `postgres://postgres@${host}:5432/${name}`;

describe("testDatabaseProblem: which addresses may be emptied", () => {
  it.each(["acdri_test", "acdri_test_venues", "acdri_test_q113d", "ACDRI_TEST", "my-test-db", "test", "erp_tests_2"])("allows the local database %s", (name) => {
    expect(testDatabaseProblem(local(name))).toBeNull();
    expect(testDatabaseProblem(local(name, "127.0.0.1"))).toBeNull();
    expect(() => assertTestDatabase(local(name))).not.toThrow();
  });

  it.each(["acdri", "erp", "postgres", "neondb", "production", "acdri_live", "tes", "tset", "t_e_s_t"])("refuses the local database %s: no \"test\" in the name", (name) => {
    const problem = testDatabaseProblem(local(name));
    expect(problem).toContain(`"${name}"`);
    expect(problem).toContain("test");
    expect(() => assertTestDatabase(local(name))).toThrow(/does not have "test" in its name/);
  });

  it("refuses an address with no database name", () => {
    expect(testDatabaseProblem("postgres://postgres@localhost:5432")).toContain("no database name");
    expect(testDatabaseProblem("postgres://postgres@localhost:5432/")).toContain("no database name");
  });

  it("refuses a name with anything but letters, digits, _ and - (it is put in quotes in the DROP statement)", () => {
    expect(testDatabaseProblem(local(encodeURIComponent('acdri_test"; drop database erp; --')))).toContain("characters other than");
    expect(testDatabaseProblem(local("acdri%20test"))).toContain("characters other than");
    expect(testDatabaseProblem(local("acdri_test%2Fx"))).toContain("characters other than");
    expect(testDatabaseProblem(local("acdri_test%"))).toContain("could not be read");
  });

  it("refuses a database that is not on this computer, even with test in its name", () => {
    expect(testDatabaseProblem(local("acdri_test", "db.example.com"))).toContain("local");
    expect(testDatabaseProblem(local("acdri_test", "ep-demo-123.neon.tech"))).toContain("local");
    expect(testDatabaseProblem(local("acdri_test", "[::1]"))).toContain("local");
  });

  it("refuses an address that is not an address", () => {
    expect(testDatabaseProblem("not a url")).toContain("not a valid address");
    expect(testDatabaseProblem("")).toContain("not a valid address");
  });
});

describe("tests/db-setup.ts: refuses before it connects or drops anything", () => {
  const calls = vi.hoisted(() => ({ connect: 0, queries: [] as string[], exec: [] as string[] }));
  vi.mock("pg", () => ({
    Client: class {
      async connect() {
        calls.connect += 1;
      }
      async query(text: string) {
        calls.queries.push(text);
      }
      async end() {}
    },
  }));
  vi.mock("node:child_process", () => ({ execSync: (cmd: string) => void calls.exec.push(cmd) }));

  beforeEach(() => {
    calls.connect = 0;
    calls.queries.length = 0;
    calls.exec.length = 0;
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.TEST_DB_READY;
  });

  async function runSetupFor(address: string) {
    vi.stubEnv("TEST_DATABASE_URL", address);
    const { default: setup } = await import("../db-setup");
    return setup();
  }

  it.each(["acdri", "neondb", "postgres", "production"])("a database called %s: error, no connection, nothing dropped or created", async (name) => {
    await expect(runSetupFor(local(name))).rejects.toThrow(/does not have "test" in its name/);
    expect(calls.connect).toBe(0);
    expect(calls.queries).toEqual([]);
    expect(calls.exec).toEqual([]);
  });

  it("a name with a quote in it: error, nothing connected", async () => {
    await expect(runSetupFor(local(encodeURIComponent('x_test" with (force); drop database erp; --')))).rejects.toThrow(/characters other than/);
    expect(calls.connect).toBe(0);
    expect(calls.queries).toEqual([]);
  });

  it("a database that is not on this computer: error, nothing connected", async () => {
    await expect(runSetupFor(local("acdri_test", "db.example.com"))).rejects.toThrow(/local/);
    expect(calls.connect).toBe(0);
    expect(calls.queries).toEqual([]);
  });

  it("a private test database: dropped and created by its own name, then the schema is pushed to it", async () => {
    await runSetupFor(local("acdri_test_venues"));
    expect(calls.connect).toBe(1);
    expect(calls.queries).toEqual(['drop database if exists "acdri_test_venues" with (force)', 'create database "acdri_test_venues"']);
    expect(calls.exec).toEqual(["npx drizzle-kit push --force"]);
    expect(process.env.TEST_DB_READY).toBe(local("acdri_test_venues"));
  });
});
