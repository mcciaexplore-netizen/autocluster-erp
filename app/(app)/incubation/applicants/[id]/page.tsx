import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ApplicantDetail } from "@/components/incubation/applicants-view";
import { getApplicant } from "@/lib/incubation-more-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Start-up asking to join" };

export default function Page({ params }: PageProps<"/incubation/applicants/[id]">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: Pick<PageProps<"/incubation/applicants/[id]">, "params">) {
  return <ApplicantDetail data={await getApplicant((await params).id)} />;
}
