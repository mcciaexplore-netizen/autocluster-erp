/**
 * Vitest global setup for database tests.
 * Builds a fresh LOCAL test database (acdri_test) from the current schema.
 * It never touches the database in .env.local. It also refuses, before connecting, any database whose name does not contain "test" (Issue #119).
 */
import { execSync } from "node:child_process";
import { Client } from "pg";
import { assertTestDatabase } from "./db-guard";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? `postgres://${process.env.USER ?? "postgres"}@localhost:5432/acdri_test`;

export default async function setup() {
  assertTestDatabase(TEST_DB_URL); // refuses a name without "test" or a database that is not on this computer, before anything connects or is dropped
  const u = new URL(TEST_DB_URL);
  const admin = new Client({ connectionString: `${u.protocol}//${u.username}${u.password ? ":" + u.password : ""}@${u.host}/postgres` });
  try {
    await admin.connect();
  } catch {
    console.warn("\n[db tests] No local Postgres found, database tests will be skipped.\n");
    process.env.SKIP_DB_TESTS = "1";
    return;
  }
  const name = u.pathname.slice(1);
  await admin.query(`drop database if exists "${name}" with (force)`);
  await admin.query(`create database "${name}"`);
  await admin.end();
  execSync("npx drizzle-kit push --force", {
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL_UNPOOLED: TEST_DB_URL, DATABASE_URL: TEST_DB_URL },
  });
  process.env.TEST_DB_READY = TEST_DB_URL;
}
