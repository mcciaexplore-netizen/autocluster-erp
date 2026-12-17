import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EventDetailView } from "@/components/events/event-detail-view";
import { Skeleton } from "@/components/ui/skeleton";
import { publicEventPage } from "@/lib/event-pages-data";

/**
 * The public page of one event: its details and the page staff wrote for it in the ERP (Events > Page). It needs no
 * sign-in (proxy.ts lets /website through) and shows only events switched on for the website. The main website can
 * link or embed this page, or read the same page as JSON from /api/public/events/{slug}/page.
 */
export const metadata: Metadata = { title: { absolute: "Event" } };

export default function PublicEventPage({ params }: PageProps<"/website/events/[slug]">) {
  return (
    <main className="mx-auto min-h-dvh max-w-4xl px-4 py-10 md:py-14">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Event params={params} />
      </Suspense>
    </main>
  );
}

async function Event({ params }: { params: PageProps<"/website/events/[slug]">["params"] }) {
  const { slug } = await params;
  const p = await publicEventPage(slug);
  if (!p) notFound();
  return <EventDetailView event={p.event} html={p.html} org={p.org} />;
}
