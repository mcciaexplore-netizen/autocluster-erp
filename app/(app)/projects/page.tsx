import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { BoardView } from "@/components/projects/board-view";
import { getBoard } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Project board" };

export default function ProjectBoardPage() {
  return (
    <>
      <PageHeader title="Project board" description="Every confirmed enquiry, from Material in to Payment. Open a card for its steps, timeline, plan, material and challans." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  return <BoardView data={await getBoard()} />;
}
