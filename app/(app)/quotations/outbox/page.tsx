import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { OutboxView } from "@/components/quotations/outbox-view";
import { mailConnected } from "@/lib/quotes/mail";
import { getOutbox } from "@/lib/quotes-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Test Request Form outbox" };

export default function OutboxPage() {
  return (
    <>
      <PageHeader title="Test Request Form outbox" description="The Test Request Forms made for enquiries, and the emails that carry them to the customer." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  const rows = await getOutbox();
  return <OutboxView rows={rows} connected={mailConnected()} />;
}
