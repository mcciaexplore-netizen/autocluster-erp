import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { readSharedLists } from "@/db/list-writer";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { SharedListEditor } from "@/components/settings/shared-lists";
import { Skeleton } from "@/components/ui/skeleton";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Lists" };

export default function ListsPage() {
  return (
    <AreaGate perm="settings.edit" area="Lists">
      <PageHeader
        title="Lists"
        description="The ERP's departments, branches and designations: one list for every module. Payment Desk, HR and Approvals follow these. People are in Settings > Users; suppliers (Payment Desk vendors) in Inventory."
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  await connection();
  const [lists, counts] = await Promise.all([
    readSharedLists(db),
    db.execute<{ kind: string; key: string; n: number }>(sql`
      select 'department' as kind, ud.dept_code as key, count(*)::int as n from user_departments ud join app_users u on u.id = ud.user_id where u.deactivated_at is null group by ud.dept_code
      union all select 'branch', branch_id::text, count(*)::int from app_users where branch_id is not null and deactivated_at is null group by branch_id
      union all select 'designation', designation_id::text, count(*)::int from app_users where designation_id is not null and deactivated_at is null group by designation_id`),
  ]);
  const n = (kind: string, key: string) => counts.rows.find((c) => c.kind === kind && c.key === key)?.n ?? 0;
  return (
    <div className="flex flex-col gap-6">
      <SharedListEditor kind="department" rows={lists.departments.map((r) => ({ ...r, people: n("department", r.key) }))} />
      <SharedListEditor kind="branch" rows={lists.branches.map((r) => ({ ...r, people: n("branch", r.key) }))} />
      <SharedListEditor kind="designation" rows={lists.designations.map((r) => ({ ...r, people: n("designation", r.key) }))} />
    </div>
  );
}
