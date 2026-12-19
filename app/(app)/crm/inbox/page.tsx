import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { InboxView } from "@/components/crm/inbox/inbox-view";
import { getInbox } from "@/lib/crm-m3-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Enquiry inbox" };

export default function InboxPage() {
  return (
    <AreaGate perm="crm.edit" area="the enquiry inbox">
      <PageHeader title="Enquiry inbox" description="Emails that came to the enquiry mailbox. You choose which ones become enquiries: nothing is created by itself." />
      <Suspense fallback={<FormSkeleton />}>
        <Inbox />
      </Suspense>
    </AreaGate>
  );
}

async function Inbox() {
  return <InboxView view={await getInbox()} />;
}
