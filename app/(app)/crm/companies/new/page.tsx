import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { NewCompanyPage } from "@/components/crm/companies/company-pages";
import { Button } from "@/components/ui/button";
import { companyLists } from "@/lib/crm-m3-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Add company" };

export default function Page() {
  return (
    <AreaGate perm="crm.edit" area="adding companies">
      <div className="mx-auto max-w-4xl">
        <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
          <Link href="/crm/companies">
            <ArrowLeft aria-hidden /> All companies
          </Link>
        </Button>
        <PageHeader title="Add company" description="Add the company first, then its contact people. Each contact needs a mobile number and an email." />
        <Suspense fallback={<FormSkeleton />}>
          <Form />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Form() {
  return <NewCompanyPage lists={await companyLists()} />;
}
