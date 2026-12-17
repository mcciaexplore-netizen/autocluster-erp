import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { EventForm } from "@/components/events/event-form";
import { Skeleton } from "@/components/ui/skeleton";
import { allow } from "@/lib/auth/guard";
import { getEventPageContent } from "@/lib/event-pages-data";
import { getEvent, getEventPosterDataUrl, listEventCategories } from "@/lib/events-data";
import { isUploadedPoster } from "@/lib/events/poster";
import type { EventFormValues } from "@/lib/validation/events";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Change event" };

export default function EditEventPage({ params }: PageProps<"/events/[id]/edit">) {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Change event" />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Form params={params} />
      </Suspense>
    </div>
  );
}

async function Form({ params }: { params: PageProps<"/events/[id]/edit">["params"] }) {
  const { id } = await params;
  const g = await allow("events.edit");
  if (!g.ok) forbidden();
  const [e, categories, { page, org }, poster] = await Promise.all([getEvent(id), listEventCategories(), getEventPageContent(id), getEventPosterDataUrl(id)]);
  if (!e) notFound();
  const initial: EventFormValues = {
    title: e.title,
    category: e.category ?? "",
    summary: e.summary ?? "",
    description: e.description ?? "",
    startDate: e.startDate,
    endDate: e.endDate === e.startDate ? "" : e.endDate,
    startTime: e.startTime ?? "",
    endTime: e.endTime ?? "",
    venue: e.venue ?? "",
    address: e.address ?? "",
    // An uploaded picture is shown by the poster chooser, not as a "link".
    posterUrl: isUploadedPoster(e.posterUrl) ? "" : (e.posterUrl ?? ""),
    registrationUrl: e.registrationUrl ?? "",
    showOnWebsite: e.showOnWebsite,
    feeKind: e.price === null ? "none" : e.price === 0 ? "free" : "paid",
    feeAmount: e.price ? String(e.price) : "",
  };
  return <EventForm eventId={e.id} initial={initial} categories={categories} org={org} page={page} poster={poster} />;
}
