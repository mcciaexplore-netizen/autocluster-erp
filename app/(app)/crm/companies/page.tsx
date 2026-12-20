import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Can } from "@/components/auth/permissions-provider";
import { CompanyList } from "@/components/crm/companies/company-list";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { getCompanyList } from "@/lib/crm-m3-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Companies" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function CompaniesPage({ searchParams }: PageProps<"/crm/companies">) {
  return (
    <div>
      <PageHeader
        title="Companies"
        description="The companies you deal with, their contact people, certificates and NDAs."
        actions={
          <Can perm="crm.edit">
            <Button asChild>
              <Link href="/crm/companies/new">
                <Plus aria-hidden /> Add company
              </Link>
            </Button>
          </Can>
        }
      />
      <Suspense fallback={<FormSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/crm/companies">["searchParams"] }) {
  const sp = await searchParams;
  const filters = { q: one(sp.q), type: one(sp.type), tag: one(sp.tag) };
  const data = await getCompanyList(filters);
  return <CompanyList rows={data.rows} lists={data.lists} filters={filters} />;
}
