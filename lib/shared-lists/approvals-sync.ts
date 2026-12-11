/**
 * Shared lists for Approvals: its Departments and Branches lists follow the ERP's (Settings > Lists). One Approvals row per ERP item
 * (linked by erp_code / erp_id; an existing row with the same name is adopted); name, order and on/off follow the ERP. An Approvals row
 * with no ERP item is switched off (requests and budgets that already use it keep it).
 *
 * Idempotent. Plain module (no Next.js), used by the after-change hook, scripts and tests.
 */
import { asc, sql } from "drizzle-orm";
import type { DB } from "../../db/client";
import { branches, departments } from "../../db/schema";
import { aprBranches, aprDepartments } from "../../db/schema-approvals";

const lower = (v: string) => v.trim().toLowerCase();
type Item = { key: string; name: string; sort: number; active: boolean };
type Row = { id: string; name: string; sort: number; active: boolean; link: string | null };

async function follow(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], table: typeof aprDepartments | typeof aprBranches, link: "erpCode" | "erpId", items: Item[]): Promise<number> {
  const t = table as typeof aprDepartments;
  const linkCol = link === "erpCode" ? aprDepartments.erpCode : aprBranches.erpId;
  const rows: Row[] = (await tx.select({ id: t.id, name: t.name, sort: t.sort, active: t.active, link: linkCol }).from(t)) as Row[];
  let changed = 0;
  const kept = new Set<string>();
  for (const item of items) {
    let row = rows.find((r) => r.link === item.key) ?? rows.find((r) => !r.link && lower(r.name) === lower(item.name));
    const clash = rows.find((r) => r !== row && lower(r.name) === lower(item.name));
    if (clash && !clash.link) {
      clash.name = `${clash.name} (old)`;
      clash.active = false;
      await tx.update(t).set({ name: clash.name, active: false }).where(sql`${t.id} = ${clash.id}`);
      changed++;
    }
    const want = { name: item.name, sort: item.sort, active: item.active, [link]: item.key };
    if (!row) {
      const [made] = await tx.insert(t).values(want as typeof aprDepartments.$inferInsert).returning({ id: t.id });
      row = { id: made.id, name: item.name, sort: item.sort, active: item.active, link: item.key };
      rows.push(row);
      changed++;
    } else if (row.name !== item.name || row.sort !== item.sort || row.active !== item.active || row.link !== item.key) {
      await tx.update(t).set(want as Partial<typeof aprDepartments.$inferInsert>).where(sql`${t.id} = ${row.id}`);
      Object.assign(row, { name: item.name, sort: item.sort, active: item.active, link: item.key });
      changed++;
    }
    kept.add(row.id);
  }
  for (const r of rows) {
    if (kept.has(r.id) || !r.active) continue;
    await tx.update(t).set({ active: false }).where(sql`${t.id} = ${r.id}`);
    changed++;
  }
  return changed;
}

/** Brings Approvals' Departments and Branches in line with the ERP's lists. Returns how many rows changed. */
export async function syncApprovalsLists(db: DB): Promise<number> {
  const [depts, brs] = await Promise.all([
    db.select({ code: departments.code, name: departments.name, sort: departments.sortOrder, active: departments.isActive }).from(departments).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select({ id: branches.id, name: branches.name, sort: branches.sortOrder, active: branches.isActive }).from(branches).orderBy(asc(branches.sortOrder), asc(branches.name)),
  ]);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erpone-approvals-lists'))`);
    const a = await follow(tx, aprDepartments, "erpCode", depts.map((d) => ({ key: d.code, name: d.name, sort: d.sort, active: d.active })));
    const b = await follow(tx, aprBranches, "erpId", brs.map((x) => ({ key: x.id, name: x.name, sort: x.sort, active: x.active })));
    return a + b;
  });
}
