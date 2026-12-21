import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { OrderContractNote } from "@/components/purchase/order-contract-note";
import { OrderForm } from "@/components/purchase/order-form";
import { PaymentLinks } from "@/components/purchase/payment-links";
import { Button } from "@/components/ui/button";
import { getOrderContract, getPaymentLinks } from "@/lib/purchase-extras-data";
import { getOrderPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Purchase order" };

export default function Route({ params }: PageProps<"/purchase/orders/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/orders">
          <ArrowLeft aria-hidden /> Purchase orders
        </Link>
      </Button>
      <Suspense fallback={<FormSkeleton />}>
        <Body params={params} />
      </Suspense>
    </>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getOrderPage(id);
  if (!data) notFound();
  // A saved order only: the payments and the contract it is placed under (an order not yet made has neither).
  const [contract, payments] = data.id && data.id !== "new" ? await Promise.all([getOrderContract(id), getPaymentLinks("order", id)]) : [null, null];
  return (
    <>
      {contract ? <OrderContractNote contract={contract} /> : null}
      <OrderForm data={data} />
      {payments ? <PaymentLinks data={payments} /> : null}
    </>
  );
}
