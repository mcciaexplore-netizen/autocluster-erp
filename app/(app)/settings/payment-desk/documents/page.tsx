import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { DocumentRulesForm } from "@/components/payadv/admin/document-rules-form";
import { BackLink } from "@/components/payadv/admin/shared";
import { getDocumentRulesPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Documents" };

export default function DocumentsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Documents" description="Which documents each kind of request must have attached, and how many." />
      <Suspense fallback={<FormSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { groups } = await getDocumentRulesPage();
  return <DocumentRulesForm key={JSON.stringify(groups)} groups={groups} />;
}
