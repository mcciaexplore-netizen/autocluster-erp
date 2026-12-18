import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { Suspense } from "react";
import { PageEditor } from "@/components/events/page-editor";
import { Skeleton } from "@/components/ui/skeleton";
import { allow } from "@/lib/auth/guard";
import { getEventPageForEditor } from "@/lib/event-pages-data";
import { whenLabel } from "@/lib/events/when-label";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Event page" };

export default function EventPageEditorPage({ params }: PageProps<"/events/[id]/content">) {
  return (
    <div className="mx-auto max-w-6xl">
      <Suspense fallback={<Skeleton className="h-[640px] rounded-2xl" />}>
        <Editor params={params} />
      </Suspense>
    </div>
  );
}

async function Editor({ params }: { params: PageProps<"/events/[id]/content">["params"] }) {
  const { id } = await params;
  const g = await allow("events.edit");
  if (!g.ok) forbidden();
  const data = await getEventPageForEditor(id);
  if (!data) notFound();
  return (
    <PageEditor
      key={data.event.id}
      eventId={data.event.id}
      slug={data.event.slug}
      title={data.event.title}
      showOnWebsite={data.event.showOnWebsite}
      preview={data.preview}
      org={data.org}
      initialHtml={data.page?.html ?? ""}
      initialMode={data.page?.mode ?? "visual"}
      savedLabel={data.page ? whenLabel(data.page.updatedAt) : ""}
    />
  );
}
