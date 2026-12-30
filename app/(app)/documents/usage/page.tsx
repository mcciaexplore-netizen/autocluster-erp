import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { Usage } from "@/components/documents/usage";
import { getUsage } from "@/lib/documents-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Usage" };

type Search = Promise<{ from?: string; to?: string }>;

export default function UsagePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Search }) {
  const { from, to } = await searchParams;
  return <Usage data={await getUsage({ from: typeof from === "string" ? from : undefined, to: typeof to === "string" ? to : undefined })} />;
}
