/** No test can reach a database that is not a local test database (related to Issue #119), and the app's own connection is the test database. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPool } from "@/db/client";
import { testDatabaseUrl } from "./db-guard";

const NAMES = ["TEST_DATABASE_URL", "DATABASE_URL", "DATABASE_URL_UNPOOLED"] as const;
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of NAMES) process.env[k] = saved[k]; vi.unstubAllEnvs(); });

/** Loads a made-up .env.local the way scripts/demo-data.ts loads the real one. */
function loadEnvLocal(text: string) {
  const dir = mkdtempSync(join(tmpdir(), "env-guard-"));
  try {
    writeFileSync(join(dir, ".env.local"), text);
    config({ path: join(dir, ".env.local"), quiet: true });
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const REAL = "postgres://demo@localhost:5432/acdri";
const FAR = "postgres://demo:demo@ep-demo-123.neon.tech/acdri_test";

describe("the guard on every database a test opens", () => {
  it("an address in .env.local never replaces the test database", () => {
    loadEnvLocal(NAMES.map((k) => `${k}=${REAL}`).join("\n"));
    for (const k of NAMES) expect(process.env[k]).toBe(saved[k]);
  });

  it.each([REAL, FAR])("refuses when .env.local is the only place the address comes from: %s", async (address) => {
    for (const k of NAMES) delete process.env[k];
    loadEnvLocal(NAMES.map((k) => `${k}=${address}`).join("\n"));
    expect(process.env.TEST_DATABASE_URL).toBe(address); // it was read, so only the guard stops it
    expect(() => testDatabaseUrl()).toThrow(/does not have "test" in its name|local test database/);
    // The way the app and the helpers connect, and a client on its own.
    const pool = createPool(process.env.DATABASE_URL!, 1);
    await expect(pool.query("select 1")).rejects.toThrow(/A test tried to open a database it may not use/);
    await pool.end();
    await expect(new Client({ connectionString: address }).connect()).rejects.toThrow(/A test tried to open a database it may not use/);
  });

  it("refuses a database named by PGHOST and PGDATABASE, or by nothing", async () => {
    vi.stubEnv("PGHOST", "db.example.com");
    vi.stubEnv("PGDATABASE", "acdri_test");
    await expect(new Client().connect()).rejects.toThrow(/may not use/);
    vi.stubEnv("PGHOST", "localhost");
    vi.stubEnv("PGDATABASE", "acdri");
    await expect(new Client().connect()).rejects.toThrow(/may not use/);
  });

  it.skipIf(!!process.env.SKIP_DB_TESTS)("the app's own database is the test database", async () => {
    const { db } = await import("@/db");
    const name = (await db.execute<{ n: string }>(sql`select current_database() as n`)).rows[0].n;
    expect(name).toBe(new URL(testDatabaseUrl()).pathname.slice(1));
    expect(name).toMatch(/test/i);
  });
});
