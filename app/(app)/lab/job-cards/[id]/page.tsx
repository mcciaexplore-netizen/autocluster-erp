import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextStepOf } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { JobCardForm } from "@/components/lab/job-card-form";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getJobCardPage } from "@/lib/lab-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Job card" };

export default function Route({ params }: PageProps<"/lab/job-cards/[id]">) {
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
  const data = await getJobCardPage(id);
  if (!data) notFound();
  return (
    <>
      <NextStepOf kind="job_card" id={id} />
      <JobCardForm data={data} uploadEnv={blobEnv()} />
    </>
  );
}
