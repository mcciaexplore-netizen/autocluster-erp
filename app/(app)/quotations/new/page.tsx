import type { Metadata } from "next";
import Link from "next/link";
import { FileWarning, Inbox } from "lucide-react";
import { Suspense } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { QuotationBuilder as AcdriBuilder } from "@/components/quotations/acdri/builder";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getBuilderData, listQuotableEnquiries } from "@/lib/quotes-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata: Metadata = { title: "Create quotation" };

export default function NewQuotationPage({ searchParams }: PageProps<"/quotations/new">) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Builder searchParams={searchParams} />
    </Suspense>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * One quotation sheet: ACDRI's, made from an enquiry. With an enquiry (?lead=) the sheet opens; without one the person chooses the enquiry
 * first. (The earlier four-step builder is no longer reached from here; it stays for quotations already made with it.)
 */
async function Builder({ searchParams }: { searchParams: PageProps<"/quotations/new">["searchParams"] }) {
  const sp = await searchParams;
  const rawLead = first(sp.lead);
  if (rawLead && UUID.test(rawLead)) {
    const data = await getBuilderData({ leadId: rawLead, mode: "new", uploadEnv: blobEnv() });
    return (
      <>
        <PageHeader title="Create quotation" description="Made from the enquiry. The company, address, GST and contact are copied in; rates and totals are worked out as you type." />
        {"error" in data ? <EmptyState icon={FileWarning} title="This quotation cannot be made yet" description={data.error} /> : <AcdriBuilder data={data} key={rawLead} />}
      </>
    );
  }
  const rawCustomer = first(sp.customer);
  const customerId = rawCustomer && UUID.test(rawCustomer) ? rawCustomer : null;
  const enquiries = await listQuotableEnquiries({ customerId });
  return (
    <>
      <PageHeader title="Create quotation" description="A quotation is made from an enquiry. Choose the enquiry you are quoting." />
      {customerId ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Only this customer&apos;s enquiries are shown.{" "}
          <Link href="/quotations/new" className="font-medium text-primary underline underline-offset-2">
            Show every enquiry
          </Link>
        </p>
      ) : null}
      {enquiries.length ? (
        <ul className="flex flex-col gap-3" aria-label="Enquiries ready to quote">
          {enquiries.map((e) => (
            <li key={e.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="wrap-anywhere font-medium">
                  <span className="tabular-nums text-muted-foreground">{e.leadNo}</span> {e.title}
                </p>
                <p className="wrap-anywhere text-sm text-muted-foreground">
                  {e.companyName}
                  {e.deptCodes.length ? ` · ${e.deptCodes.join(", ")}` : ""} · {e.stageName}
                </p>
              </div>
              <Button asChild size="lg" className="shrink-0">
                <Link href={`/quotations/new?lead=${e.id}`}>Make the quotation</Link>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={Inbox}
          title="No enquiry is ready to quote"
          description="A quotation is made from an enquiry at the Quotation, Approvals, Quotation to Customer, Negotiation or ERP Quotation step. Move the enquiry to one of these steps in the CRM first."
          action={
            <Button asChild size="lg">
              <Link href="/crm">Open the CRM</Link>
            </Button>
          }
        />
      )}
    </>
  );
}
