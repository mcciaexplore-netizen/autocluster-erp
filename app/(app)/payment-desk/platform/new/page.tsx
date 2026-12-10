import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { BackLink } from "@/components/payadv/admin/shared";
import { EMPTY_ORG, OrgForm } from "@/components/payadv/platform/org-form";
import { getPlatformNewOrganization } from "@/lib/payadv/data/platform";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Add organisation" };

export default function NewOrganisationPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/payment-desk/platform">All organisations</BackLink>
      <PageHeader title="Add organisation" description="Its details and its first administrator, in one step. You'll see the administrator's temporary password once." />
      <Suspense fallback={<FormSkeleton />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  await getPlatformNewOrganization();
  return <OrgForm orgId={null} initial={EMPTY_ORG} />;
}
