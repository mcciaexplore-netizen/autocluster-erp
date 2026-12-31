import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ApplicantList } from "@/components/incubation/applicants-view";
import { getApplicants } from "@/lib/incubation-more-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Start-ups asking to join" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <ApplicantList data={await getApplicants()} />;
}
