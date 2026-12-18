/**
 * The live setup's repair of an OLD HR Studio schema (lib/hrstudio-import/schema-upgrade.ts), against ERP1's real Postgres, inside one transaction
 * that is rolled back (nothing is left behind). It proves: an old "employee_email" index (every email different, blank ones too) is brought to the
 * current rule so two people with no email can both be saved, a real duplicate email is still refused, the current index is left alone, and a
 * second run does nothing.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upgradeEmployeeEmailIndex } from "@/lib/hrstudio-import/schema-upgrade";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { pool } = testDb();
const schemaSql = readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8");
let c: PoolClient;

const addEmployee = (id: string, email: string) =>
  c.query(`INSERT INTO hrstudio.records(org_id,id,kind,data,created_at) VALUES ('o1',$1,'employees',$2,'2026-12-18')`, [id, JSON.stringify({ name: id, email })]);
const indexDef = async () => String((await c.query(`SELECT indexdef FROM pg_indexes WHERE schemaname='hrstudio' AND indexname='employee_email'`)).rows[0]?.indexdef);

describe.skipIf(skip)("HR Studio live setup: old employee email rule", () => {
  beforeAll(async () => {
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query(schemaSql);
    await c.query(`INSERT INTO hrstudio.organizations(id,slug,settings) VALUES ('o1','zz-schema-upgrade','{}')`);
  });
  afterAll(async () => {
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  it("leaves the current index alone", async () => {
    expect(await upgradeEmployeeEmailIndex(c, schemaSql)).toBe(false);
  });

  it("brings an old index (blank emails collide) up to the current rule, once", async () => {
    await c.query(`DROP INDEX hrstudio.employee_email`);
    await c.query(`CREATE UNIQUE INDEX employee_email ON hrstudio.records(org_id,lower(data::jsonb->>'email')) WHERE kind='employees'`);
    await addEmployee("a", "");
    await c.query("SAVEPOINT s");
    await expect(addEmployee("b", "")).rejects.toThrow(/employee_email/);
    await c.query("ROLLBACK TO SAVEPOINT s");

    expect(await upgradeEmployeeEmailIndex(c, schemaSql)).toBe(true);
    expect(await indexDef()).toMatch(/<>\s*''/);
    await addEmployee("b", "");
    await addEmployee("c", "");
    await addEmployee("d", "Same@Example.com");
    await c.query("SAVEPOINT s2");
    await expect(addEmployee("e", "same@example.com")).rejects.toThrow(/employee_email/);
    await c.query("ROLLBACK TO SAVEPOINT s2");
    expect(await upgradeEmployeeEmailIndex(c, schemaSql)).toBe(false);
  });
});
