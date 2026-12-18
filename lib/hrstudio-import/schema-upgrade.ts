/* eslint-disable */
/**
 * Brings an OLD HR Studio schema up to the current employee-email rule (used by scripts/vercel-hr-setup.mts right after it runs schema.sql).
 *
 * schema.sql only says CREATE ... IF NOT EXISTS, so a database whose "hrstudio" schema was made by an older version keeps the old index: there every
 * employee needed a DIFFERENT email, blank ones included, so the second person without an email was refused ("duplicate key ... employee_email"; the
 * Who's Who has 18 people listed with a shared department mailbox and so no email). The schema's own note gives the fix: drop that index and make it
 * again with the current definition. That only RELAXES the rule (blank emails are exempt), so no existing record can break it, and it is done in
 * the caller's transaction. Does nothing when the index is already the current one (or was just made by schema.sql).
 */
export type SqlClient = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export async function upgradeEmployeeEmailIndex(client: SqlClient, schemaSql: string): Promise<boolean> {
  const found = await client.query(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'hrstudio' AND indexname = 'employee_email'`);
  if (!found.rows[0]) return false;
  if (/<>\s*''/.test(String(found.rows[0].indexdef))) return false;
  const create = schemaSql.match(/CREATE UNIQUE INDEX IF NOT EXISTS employee_email[^;]*;/)?.[0];
  if (!create) throw new Error("HR Studio's schema.sql has no employee_email rule to bring the old index up to.");
  await client.query(`DROP INDEX IF EXISTS hrstudio.employee_email`);
  await client.query(create);
  return true;
}
