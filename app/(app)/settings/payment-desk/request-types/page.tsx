import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { RequestTypesForm } from "@/components/payadv/admin/request-types-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { getRequestTypesPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Request types" };

export default function RequestTypesPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Request types" description="Which kinds of request people can make, what they are called, and how their numbers start." />
      <Suspense fallback={<FormSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { types, financialYear } = await getRequestTypesPage();
  return <RequestTypesForm key={JSON.stringify(types)} initial={types} financialYear={financialYear} />;
}
