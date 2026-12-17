import type { Metadata } from "next";
import { CalendarDays, Clock, MapPin } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { parseEventWhen, publicEvents, publicOrgName } from "@/lib/events-data";
import type { PublicEvent } from "@/lib/events/rules";
import { cn } from "@/lib/utils";

/**
 * The public Events page: every event that is switched on for the website, newest news first. It needs no sign-in
 * (proxy.ts lets /website through) and shows exactly what the feed at /api/public/events carries, so the main website
 * can link or embed this page, or build its own page from the feed. Staff register events under Events in the ERP.
 */
export const metadata: Metadata = { title: { absolute: "Events" } };

export default function PublicEventsPage({ searchParams }: PageProps<"/website/events">) {
  return (
    <main className="mx-auto min-h-dvh max-w-5xl px-4 py-10 md:py-14">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Events searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Events({ searchParams }: { searchParams: PageProps<"/website/events">["searchParams"] }) {
  const sp = await searchParams;
  const when = parseEventWhen(Array.isArray(sp.when) ? sp.when[0] : sp.when) === "past" ? "past" : "upcoming";
  const [{ events }, org] = await Promise.all([publicEvents({ which: when }), publicOrgName()]);
  return (
    <>
      <header className="mb-8">
        {org ? <p className="text-sm font-medium uppercase tracking-wide text-muted-foreground">{org}</p> : null}
        <h1 className="font-title text-4xl text-primary md:text-5xl">Events</h1>
        <nav aria-label="Which events" className="mt-5 flex gap-2">
          <Tab href="/website/events" current={when === "upcoming"}>
            Upcoming
          </Tab>
          <Tab href="/website/events?when=past" current={when === "past"}>
            Past events
          </Tab>
        </nav>
      </header>
      {events.length ? (
        <ul className="grid gap-5 md:grid-cols-2">
          {events.map((e) => (
            <EventCard key={e.id} e={e} />
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed bg-card px-6 py-14 text-center text-muted-foreground">
          {when === "upcoming" ? "No upcoming events right now. Please check back soon." : "No past events to show."}
        </p>
      )}
    </>
  );
}

function Tab({ href, current, children }: { href: string; current: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn("rounded-full border px-4 py-2 text-sm font-medium", current ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-primary")}
    >
      {children}
    </Link>
  );
}

function EventCard({ e }: { e: PublicEvent }) {
  const cancelled = e.status === "cancelled";
  const canRegister = !!e.registrationUrl && !cancelled && e.timing !== "past";
  return (
    <li id={e.slug} className="flex scroll-mt-6 flex-col overflow-hidden rounded-2xl border bg-card shadow-sm">
      {e.posterUrl ? (
        // The poster is any web address staff gave, so it is not one of the sites next/image is set up for.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={e.posterUrl} alt="" loading="lazy" className={cn("aspect-video w-full object-cover", cancelled && "opacity-60 grayscale")} />
      ) : null}
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center gap-2">
          {e.category ? <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-primary">{e.category}</span> : null}
          {cancelled ? (
            <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">Cancelled</span>
          ) : e.timing === "today" ? (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Happening now</span>
          ) : null}
        </div>
        <h2 className={cn("text-xl font-semibold text-primary", cancelled && "line-through decoration-1")}>{e.title}</h2>
        <ul className="space-y-1.5 text-sm text-muted-foreground">
          <li className="flex items-start gap-2">
            <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{e.dateLabel}</span>
          </li>
          {e.timeLabel ? (
            <li className="flex items-start gap-2">
              <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{e.timeLabel}</span>
            </li>
          ) : null}
          {e.placeLabel ? (
            <li className="flex items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{e.placeLabel}</span>
            </li>
          ) : null}
        </ul>
        {e.summary ? <p>{e.summary}</p> : null}
        {e.description ? (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-primary">More about this event</summary>
            <p className="mt-2 whitespace-pre-line text-muted-foreground">{e.description}</p>
          </details>
        ) : null}
        {canRegister ? (
          <a
            href={e.registrationUrl!}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-auto inline-flex h-11 w-fit items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Register
          </a>
        ) : null}
      </div>
    </li>
  );
}
