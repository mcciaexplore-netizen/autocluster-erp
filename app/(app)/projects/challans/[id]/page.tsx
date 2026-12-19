import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ChallanPaper } from "@/components/projects/challan-sheet";
import { getChallanSheet } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Challan" };

export default function ChallanPage({ params }: PageProps<"/projects/challans/[id]">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getChallanSheet(id);
  if (!c) notFound();
  return <ChallanPaper c={c} />;
}
