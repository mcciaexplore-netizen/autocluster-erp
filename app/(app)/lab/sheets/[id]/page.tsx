import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextStepOf } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { SheetForm } from "@/components/lab/sheet-form";
import { Button } from "@/components/ui/button";
import { getSheetPage } from "@/lib/lab-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Data sheet" };

export default function Route({ params }: PageProps<"/lab/sheets/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/lab">
          <ArrowLeft aria-hidden /> Lab work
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
  const data = await getSheetPage(id);
  if (!data) notFound();
  return (
    <>
      <NextStepOf kind="sheet" id={id} />
      <SheetForm data={data} />
    </>
  );
}
