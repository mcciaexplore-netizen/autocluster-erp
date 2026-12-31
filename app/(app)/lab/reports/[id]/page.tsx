import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextStepOf } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ReportForm } from "@/components/lab/report-form";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getReportPage } from "@/lib/lab-report-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Test report" };

export default function Route({ params, searchParams }: PageProps<"/lab/reports/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/lab">
          <ArrowLeft aria-hidden /> Lab work
        </Link>
      </Button>
      <Suspense fallback={<ListSkeleton />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const version = typeof sp.version === "string" ? sp.version : null;
  const data = await getReportPage(id, version);
  if (!data) notFound();
  return (
    <>
      <NextStepOf kind="report" id={id} />
      <ReportForm data={data} uploadEnv={blobEnv()} />
    </>
  );
}
