import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { AuditView } from "@/components/payadv/admin/audit-view";
import { BackLink } from "@/components/payadv/admin/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { auditFiltersFromParams } from "@/lib/payadv/admin/audit-filters";
import { getAuditPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Audit log" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function AuditPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Audit log" description="Who did what and when, for every request and every change in the back office. You can only look; nothing here can be changed." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const filters = auditFiltersFromParams(await searchParams);
  const data = await getAuditPage(filters);
  return <AuditView rows={data.rows} total={data.total} page={data.page} pages={data.pages} actions={data.actions} filters={filters} />;
}
