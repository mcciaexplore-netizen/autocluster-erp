import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextApproval } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { InvoiceView } from "@/components/invoicing/invoice-view";
import { Button } from "@/components/ui/button";
import { getInvoicePage } from "@/lib/invoicing-docs-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Invoice" };

export default function Route({ params }: PageProps<"/invoicing/invoices/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/invoicing/invoices">
          <ArrowLeft aria-hidden /> Invoices
        </Link>
      </Button>
      <Suspense fallback={<ListSkeleton />}>
        <Body params={params} />
      </Suspense>
    </>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getInvoicePage(id);
  if (!data) notFound();
  // The screen keeps what was typed in its own state; a new set of lines (after a save, or after another sales order was added) starts it afresh.
  return (
    <>
      <NextApproval kinds={["invoice_doc_cancel"]} id={id} />
      <InvoiceView key={data.d.lines.map((l) => l.id).join(",")} data={data} />
    </>
  );
}
