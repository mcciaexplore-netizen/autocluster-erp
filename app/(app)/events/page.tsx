import type { Metadata } from "next";
import { ExternalLink, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Can } from "@/components/auth/permissions-provider";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { EventsList } from "@/components/events/events-list";
import { Button } from "@/components/ui/button";
import { listEvents, parseEventWhen } from "@/lib/events-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Events" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "");

export default function EventsPage({ searchParams }: PageProps<"/events">) {
  return (
    <div>
      <PageHeader
        title="Events"
        description="Register an event once. It shows on the main website's Events page by itself."
        actions={
          <>
            <Button asChild variant="outline">
              <a href="/website/events" target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden /> View public page
              </a>
            </Button>
            <Can perm="events.edit">
              <Button asChild>
                <Link href="/events/new">
                  <Plus aria-hidden /> Register event
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Suspense fallback={<ListSkeleton rows={4} />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/events">["searchParams"] }) {
  const sp = await searchParams;
  const when = parseEventWhen(one(sp.when));
  const q = one(sp.q).slice(0, 80);
  const { rows, counts } = await listEvents(when, q);
  return <EventsList rows={rows} counts={counts} when={when} q={q} />;
}
