import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { AuthoritiesSection } from "@/components/payadv/masters/authorities-section";
import { ImportButton } from "@/components/payadv/masters/import-button";
import { StaffList } from "@/components/payadv/masters/staff-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getStaffPage } from "@/lib/payadv/data/staff";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Staff & Recommending Authorities" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function StaffPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader
        title="Staff & Recommending Authorities"
        description="Staff members drive the request form's name auto-fill; recommending authorities are the pool of recommending officers assigned to them."
        actions={
          <>
            <ImportButton kind="staff" />
            <Button asChild size="lg">
              <Link href="/payment-desk/staff/new">
                <Plus aria-hidden /> New Staff Member
              </Link>
            </Button>
          </>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getStaffPage(await searchParams);
  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="authorities-h" className="flex flex-col gap-4">
        <h2 id="authorities-h" className="text-xl font-semibold text-primary">
          Recommending Authorities
        </h2>
        <AuthoritiesSection authorities={d.authorities} people={d.people} />
      </section>
      <section aria-labelledby="staff-h" className="flex flex-col gap-4">
        <h2 id="staff-h" className="text-xl font-semibold text-primary">
          Staff Members
        </h2>
        <StaffList rows={d.rows} total={d.total} page={d.page} totalPages={d.totalPages} filters={d.filters} departments={d.departments} branches={d.branches} />
      </section>
      {d.canManageStructure ? (
        <p className="text-sm text-muted-foreground">
          Departments, branches and designations are managed in the back office:{" "}
          <Link href="/settings/payment-desk/departments" className="font-medium text-primary underline">
            Departments
          </Link>
          ,{" "}
          <Link href="/settings/payment-desk/branches" className="font-medium text-primary underline">
            Branches
          </Link>
          ,{" "}
          <Link href="/settings/payment-desk/designations" className="font-medium text-primary underline">
            Designations
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
