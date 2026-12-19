import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { QuoteSettingsForm } from "@/components/quotations/settings-form";
import { blobEnv } from "@/lib/blob";
import { getQuoteSettings } from "@/lib/quotes-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Quotation settings" };

/** Settings > Quotations: one tab for everything that sets up the quotation sheet, the rates and discounts, and the Test Request Form. */
export default function QuotationSettingsPage() {
  return (
    <AreaGate perm="settings.edit" module="quotations" area="the quotation settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Quotations" description="The quotation sheet, number pattern, tax, facility lists and rates, discounts, terms, sign-off lines and the Test Request Form." />
        <Suspense fallback={<FormSkeleton />}>
          <Form />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Form() {
  const data = await getQuoteSettings();
  return <QuoteSettingsForm data={data} uploadEnv={blobEnv()} />;
}
