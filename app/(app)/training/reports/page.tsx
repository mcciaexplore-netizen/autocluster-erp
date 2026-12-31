import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ReportView } from "@/components/training/report-view";
import { getTrainingReport } from "@/lib/training-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Training report" };

export default function TrainingReportPage({ searchParams }: PageProps<"/training/reports">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/training/reports">, "searchParams">) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? q[k] : undefined);
  const data = await getTrainingReport({ by: one("by"), on: one("on"), from: one("from"), to: one("to"), kind: one("kind"), status: one("status") });
  return <ReportView key={JSON.stringify([data.period, data.kind, data.status])} data={data} />;
}
