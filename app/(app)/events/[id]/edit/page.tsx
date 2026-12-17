import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { EventForm } from "@/components/events/event-form";
import { Skeleton } from "@/components/ui/skeleton";
import { allow } from "@/lib/auth/guard";
import { getEventPageContent } from "@/lib/event-pages-data";
import { getEvent, listEventCategories } from "@/lib/events-data";
import type { EventFormValues } from "@/lib/validation/events";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Change event" };

export default function EditEventPage({ params }: PageProps<"/events/[id]/edit">) {
  return (
    <div className="mx-auto max-w-5xl">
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
  const [e, categories, { page, org }] = await Promise.all([getEvent(id), listEventCategories(), getEventPageContent(id)]);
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
    posterUrl: e.posterUrl ?? "",
    registrationUrl: e.registrationUrl ?? "",
    showOnWebsite: e.showOnWebsite,
  };
  return <EventForm eventId={e.id} initial={initial} categories={categories} org={org} page={page} />;
}
