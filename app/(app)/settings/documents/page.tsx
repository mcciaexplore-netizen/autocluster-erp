import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { DocumentSettings } from "@/components/documents/settings-view";
import { getDocSettingsPage } from "@/lib/documents-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Documents settings" };

export default function DocumentSettingsPage() {
  return (
    <AreaGate perm="documents.settings" module="documents" area="the Documents settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Documents & NABL" description="Who the Quality Manager is, the types of document, what is printed on a copy and on a test report, and when reminders go out." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <DocumentSettings data={await getDocSettingsPage()} />;
}
