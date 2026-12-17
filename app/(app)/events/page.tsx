import type { Metadata } from "next";
import { ExternalLink, Plus } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { Can } from "@/components/auth/permissions-provider";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { EventsList } from "@/components/events/events-list";
import { WebsitePanel } from "@/components/events/website-panel";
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
  const [{ rows, counts }, h] = await Promise.all([listEvents(when, q), headers()]);
  // Where this ERP is open from, so the addresses shown are the ones that work for the website's team.
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return (
    <>
      <EventsList rows={rows} counts={counts} when={when} q={q} />
      <WebsitePanel origin={`${proto}://${host}`} />
    </>
  );
}
