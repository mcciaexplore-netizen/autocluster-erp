import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { DocumentDetail } from "@/components/documents/document-detail";
import { getDocumentDetail } from "@/lib/documents-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Document" };

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  return <DocumentDetail data={await getDocumentDetail((await params).id)} />;
}
