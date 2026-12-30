import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { NoticeList } from "@/components/notices/notice-list";
import { getMyNotices } from "@/lib/notices-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Notices" };

/** What the bell opens: the signed-in person's own notices from every module (Issue #125). */
export default function NoticesPage() {
  return (
    <>
      <PageHeader title="Notices" description="Reminders, decisions on your requests, and requests waiting for you." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  return <NoticeList notices={await getMyNotices()} />;
}
