import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { GrnForm } from "@/components/purchase/grn-form";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getGrnPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "New goods receipt" };

export default function Route({ searchParams }: PageProps<"/purchase/grn/new">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/grn">
          <ArrowLeft aria-hidden /> Goods receipt
        </Link>
      </Button>
      <Suspense fallback={<FormSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const data = await getGrnPage("new", { orderId: typeof q.order === "string" ? q.order : null, emergency: q.emergency === "1" });
  if (!data) notFound();
  return <GrnForm data={data} uploadEnv={blobEnv()} />;
}
