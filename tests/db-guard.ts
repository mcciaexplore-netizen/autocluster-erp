/**
 * The database tests empty and rebuild the database their address names (tests/db-setup.ts drops and recreates it; tests/payadv-reset.ts
 * truncates tables; most test files call `wipe`). Issue #119: that must never be a database that holds real work, so before anything connects
 * the address is checked here.
 *
 * Allowed: a database on THIS computer (localhost or 127.0.0.1) whose name contains "test" (capitals ignored), for example acdri_test or a
 * private name such as acdri_test_venues, and whose name is made of letters, digits, "_" and "-" only (the name is put inside quotes in the
 * SQL that drops it, so nothing else may get in). Anything else is refused with a message that says what was wrong.
 */
export function testDatabaseProblem(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "The test database address is not a valid address.";
  }
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) return "Database tests only run against a local test database (localhost).";
  let name = "";
  try {
    name = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return "The test database name could not be read.";
  }
  if (!name) return "The test database address has no database name.";
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return `The database name "${name}" has characters other than letters, digits, "_" and "-".`;
  if (!/test/i.test(name)) return `Refused: the database "${name}" does not have "test" in its name. The database tests empty and rebuild their database, so only a name like acdri_test or acdri_test_venues is allowed. Set TEST_DATABASE_URL to a test database.`;
  return null;
}

/** Throws (before anything connects) when the address is not a test database. */
export function assertTestDatabase(address: string): void {
  const problem = testDatabaseProblem(address);
  if (problem) throw new Error(problem);
}

/** The address the database tests use: TEST_DATABASE_URL, else acdri_test on this computer. Checked every time it is read, wherever the value came from. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL || `postgres://${process.env.USER ?? "postgres"}@localhost:5432/acdri_test`;
  assertTestDatabase(url);
  return url;
}

/** Why a connection may not be opened from a test, or null. Looks at where the driver would really connect, so it does not matter which variable or file the address came from. */
export function testConnectionProblem(host: string | null | undefined, database: string | null | undefined): string | null {
  return testDatabaseProblem(`postgres://${host || "no-host"}/${encodeURIComponent(database ?? "")}`);
}
