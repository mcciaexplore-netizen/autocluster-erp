import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { CustomerListView } from "@/components/crm/customer-list-view";
import { getCustomerList } from "@/lib/crm-m3-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Customer list" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The limited customer list (permission crm.customer_list, e.g. for Skill Development): companies and their contact people to look up and
 * call or email. Read-only. It shows no enquiries, stages, prices, discounts or certificates.
 */
export default function CustomerListPage({ searchParams }: PageProps<"/customer-list">) {
  return (
    <AreaGate perm="crm.customer_list" area="the customer list">
      <PageHeader title="Customer list" description="Companies and their contact people. You can look them up here; this list cannot be changed." />
      <Suspense fallback={<FormSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </AreaGate>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/customer-list">["searchParams"] }) {
  const q = one((await searchParams).q)?.trim() ?? "";
  const { rows, capped } = await getCustomerList(q);
  return <CustomerListView rows={rows} capped={capped} q={q} />;
}
