import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextApproval } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ProjectView } from "@/components/projects/project-view";
import { Button } from "@/components/ui/button";
import { getProjectPage } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Project" };

export default function ProjectPageRoute({ params }: PageProps<"/projects/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/projects">
          <ArrowLeft aria-hidden /> Project board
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
  const data = await getProjectPage(id);
  if (!data) notFound();
  return (
    <>
      <NextApproval kinds={["project_cancel"]} id={id} />
      <ProjectView data={data} />
    </>
  );
}
