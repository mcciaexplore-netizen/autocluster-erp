import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessManager } from "@/components/approvals/AccessManager";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listRoleAssignments } from "@/lib/approvals/roles";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Roles and Access" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  return (
    <>
      <PageHeader
        title="Roles and Access"
        intro="Who can open Approvals is decided in the App Hub (Administrator > Access). Here you choose who also oversees requests or manages this module. The approvers come from roles in the hub: the HR Admin, the Expense Admin and the Super Admin (set on each person's profile in User Administration)."
      />
      <AccessManager rows={await listRoleAssignments()} />
    </>
  );
}
