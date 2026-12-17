import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { EventForm } from "@/components/events/event-form";
import { Skeleton } from "@/components/ui/skeleton";
import { allow } from "@/lib/auth/guard";
import { getEventPageContent } from "@/lib/event-pages-data";
import { listEventCategories } from "@/lib/events-data";
import { forbidden } from "next/navigation";
import { EMPTY_EVENT_FORM } from "@/lib/validation/events";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Register event" };

export default function NewEventPage() {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Register event" description="Once saved, it appears on the website's Events page unless you switch that off." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  const g = await allow("events.edit");
  if (!g.ok) forbidden();
  const [categories, { org }] = await Promise.all([listEventCategories(), getEventPageContent(null)]);
  return <EventForm eventId={null} initial={EMPTY_EVENT_FORM} categories={categories} org={org} page={null} poster={null} />;
}
