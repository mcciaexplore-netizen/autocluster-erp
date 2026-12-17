import { ArrowLeft, CalendarDays, Clock, IndianRupee, MapPin } from "lucide-react";
import Link from "next/link";
import { PageFrame } from "@/components/events/page-frame";
import type { PublicEvent } from "@/lib/events/rules";
import { cn } from "@/lib/utils";

/**
 * One event's own page as visitors see it: the event's details on top, then the page staff wrote for it.
 * Used by the public page (/website/events/{slug}).
 */
export function EventDetailView({ event: e, html, org }: { event: PublicEvent; html: string; org: string }) {
  const cancelled = e.status === "cancelled";
  const canRegister = !!e.registrationUrl && !cancelled && e.timing !== "past";
  return (
    <article>
      <Link href="/website/events" className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> All events
      </Link>
      <header className="mb-6">
        {org ? <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">{org}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {e.category ? <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-primary">{e.category}</span> : null}
          {cancelled ? (
            <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">Cancelled</span>
          ) : e.timing === "today" ? (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Happening now</span>
          ) : null}
        </div>
        <h1 className={cn("mt-2 font-title text-3xl text-primary md:text-4xl", cancelled && "line-through decoration-1")}>{e.title}</h1>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-base text-muted-foreground">
          <li className="flex items-center gap-2">
            <CalendarDays className="size-4 shrink-0" aria-hidden /> {e.dateLabel}
          </li>
          {e.timeLabel ? (
            <li className="flex items-center gap-2">
              <Clock className="size-4 shrink-0" aria-hidden /> {e.timeLabel}
            </li>
          ) : null}
          {e.placeLabel ? (
            <li className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden /> {e.placeLabel}
            </li>
          ) : null}
          {e.priceLabel ? (
            <li className="flex items-center gap-2 font-medium">
              <IndianRupee className="size-4 shrink-0" aria-hidden /> {e.priceLabel === "Free" ? "Free" : `Fee ${e.priceLabel}`}
            </li>
          ) : null}
        </ul>
        {canRegister ? (
          <a
            href={e.registrationUrl!}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Register
          </a>
        ) : null}
      </header>
      {html ? (
        <div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
          <PageFrame html={html} title={`${e.title}: event page`} />
        </div>
      ) : (
        <div className="rounded-2xl border bg-card p-6">
          {e.summary ? <p className="text-lg">{e.summary}</p> : null}
          {e.description ? <p className="mt-3 whitespace-pre-line text-muted-foreground">{e.description}</p> : null}
          {!e.summary && !e.description ? <p className="text-muted-foreground">More details about this event will be added soon.</p> : null}
        </div>
      )}
    </article>
  );
}
