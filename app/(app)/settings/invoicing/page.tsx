import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { InvoicingSettingsView } from "@/components/invoicing/settings-view";
import { blobEnv } from "@/lib/blob";
import { getInvoicingSettingsPage } from "@/lib/invoicing-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Invoicing settings" };

/** Settings > Invoicing: the institute's PAN and bank, pictures, GST and printing choices, document numbers, the HSN / SAC list and reminders. */
export default function InvoicingSettingsPage() {
  return (
    <AreaGate perm="invoicing.settings" module="invoicing" area="the Invoicing settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Invoicing" description="What prints on sales orders and invoices, how they are numbered, GST and rounding, the HSN / SAC list and due-date reminders. Accounts fills these in: nothing here is filled in for you." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <InvoicingSettingsView data={await getInvoicingSettingsPage()} uploadEnv={blobEnv()} />;
}
