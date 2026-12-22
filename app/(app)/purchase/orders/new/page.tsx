import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { OrderForm } from "@/components/purchase/order-form";
import { Button } from "@/components/ui/button";
import { getOrderPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "New purchase order" };

export default function Route({ searchParams }: PageProps<"/purchase/orders/new">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/orders">
          <ArrowLeft aria-hidden /> Purchase orders
        </Link>
      </Button>
      <Suspense fallback={<FormSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams).request;
  const data = await getOrderPage("new", typeof q === "string" ? q : null);
  if (!data) notFound();
  return <OrderForm data={data} />;
}
