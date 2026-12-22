import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { departmentChoices } from "@/lib/org/department-choices";
import { Button } from "@/components/ui/button";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { loadBuilderData } from "@/components/quotations/builder/load";
import { QuotationBuilder } from "@/components/quotations/builder/quotation-builder";
import { getQuotationWithPrices } from "@/lib/data";
import { itemToDraft } from "@/lib/quote-items";
import { QuotationBuilder as AcdriBuilder } from "@/components/quotations/acdri/builder";
import { blobEnv } from "@/lib/blob";
import { getBuilderData } from "@/lib/quotes-data";
import { db } from "@/db";
import { quotations } from "@/db/schema";
import { eq } from "drizzle-orm";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Edit quotation" };

export default function EditQuotationPage({ params }: PageProps<"/quotations/[id]/edit">) {
  return (
    <>
      <PageHeader title="Edit quotation" description="Rates saved on this quotation stay the same unless you change them. You are asked for a reason when you save." />
      <Suspense fallback={<FormSkeleton />}>
        <Builder params={params} />
      </Suspense>
    </>
  );
}

async function Builder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // ACDRI's own layout (Module 4) has its own form.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    const [row] = await db.select({ layout: quotations.layout }).from(quotations).where(eq(quotations.id, id));
    if (row?.layout === "ACDRI") {
      const ad = await getBuilderData({ quotationId: id, mode: "edit", uploadEnv: blobEnv() });
      if ("error" in ad) return <EmptyState icon={Lock} title="This quotation cannot be changed" description={ad.error} />;
      return <AcdriBuilder data={ad} />;
    }
  }
  const [q, data] = await Promise.all([getQuotationWithPrices(id), loadBuilderData()]);
  if (!q) notFound();
  if (q.locked) {
    return (
      <EmptyState
        icon={Lock}
        title="This quotation is locked"
        description="Its services are being tracked on the Orders & Billing board, so it can't be edited. Open the quotation and use “Duplicate as revised quotation” to make a new version."
        action={
          <Button asChild size="lg">
            <Link href={`/quotations/${q.id}`}>Open the quotation</Link>
          </Button>
        }
      />
    );
  }
  // If the customer was deleted since, keep the quotation editable using its saved details.
  const customers = data.customers.some((c) => c.id === q.customerId)
    ? data.customers
    : [...data.customers, { ...q.customerSnapshot, tan: null, udyamNo: null, deptCodes: [], serviceIds: [] }];
  return (
    <QuotationBuilder
      {...data}
      departments={departmentChoices(data.departments, q.items.map(itemToDraft).map((d) => d.deptCode).filter((c): c is string => !!c))}
      customers={customers}
      initialCustomerId={q.customerId}
      existing={{
        id: q.id,
        quoteNo: q.quoteNo,
        status: q.status,
        customerId: q.customerId,
        quoteDate: q.quoteDate,
        validUntil: q.validUntil,
        subject: q.subject,
        notes: q.notes,
        terms: q.terms,
        lines: q.items.map(itemToDraft),
      }}
    />
  );
}
