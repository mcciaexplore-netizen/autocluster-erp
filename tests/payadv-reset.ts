/**
 * Runs before every database test file (vitest `setupFiles` of the "db" project).
 * Database test files share one test database and run one at a time. A Payment Desk test file starts from
 * empty Payment Desk tables, so organisations (and their codes) left by an earlier file can't clash with it.
 * Other files are left exactly as they were.
 */
import { Client } from "pg";
import { beforeAll, expect } from "vitest";
import { assertTestDatabase } from "./db-guard";

beforeAll(async () => {
  if (process.env.SKIP_DB_TESTS) return;
  if (!/payadv/.test(expect.getState().testPath ?? "")) return;
  const url = process.env.TEST_DATABASE_URL ?? `postgres://${process.env.USER ?? "postgres"}@localhost:5432/acdri_test`;
  assertTestDatabase(url); // it truncates tables: only ever in a database named for tests (Issue #119)
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public' and tablename like 'pa\_%'");
    if (rows.length) await client.query(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`);
  } finally {
    await client.end();
  }
});
