"use client";

import { Ban, CalendarDays, Clock, FileText, Globe, Loader2, MapPin, Pencil, RotateCcw, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { useCan } from "@/components/auth/permissions-provider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { deleteEventAction, setEventCancelledAction, setEventWebsiteAction } from "@/lib/actions/events";
import type { EventListRow, EventWhen } from "@/lib/events-data";
import { dateRangeLabel, monthShort, placeLabel, timeRangeLabel } from "@/lib/events/rules";
import { cn } from "@/lib/utils";

const TABS: { when: EventWhen; label: string }[] = [
  { when: "upcoming", label: "Upcoming" },
  { when: "past", label: "Past" },
  { when: "all", label: "All" },
];

export function EventsList({ rows, counts, when, q }: { rows: EventListRow[]; counts: Record<EventWhen, number>; when: EventWhen; q: string }) {
  const href = (w: EventWhen) => `/events?${new URLSearchParams({ ...(w !== "upcoming" ? { when: w } : {}), ...(q ? { q } : {}) }).toString()}`.replace(/\?$/, "");
  return (
    <>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <nav aria-label="Which events" className="flex gap-2">
          {TABS.map((t) => (
            <Link
              key={t.when}
              href={href(t.when)}
              aria-current={t.when === when ? "page" : undefined}
              className={cn("rounded-full border px-4 py-2 text-sm font-medium", t.when === when ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-primary")}
            >
              {t.label} <span className="tabular-nums opacity-80">({counts[t.when]})</span>
            </Link>
          ))}
        </nav>
        <form method="get" action="/events" role="search" className="relative md:w-80">
          {when !== "upcoming" ? <input type="hidden" name="when" value={when} /> : null}
          <label htmlFor="event-search" className="sr-only">
            Search events
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="event-search" type="search" name="q" defaultValue={q} placeholder="Search by name, type or venue" className="h-12 pl-11" />
        </form>
      </div>
      {rows.length ? (
        <ul className="divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <EventRow key={r.id} r={r} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={CalendarDays}
          title={q ? "No events match your search" : when === "past" ? "No past events" : when === "all" ? "No events yet" : "No upcoming events"}
          description={q ? "Try another word, or look under All." : "Register an event and it appears on the website's Events page by itself."}
        />
      )}
    </>
  );
}

function EventRow({ r }: { r: EventListRow }) {
  const can = useCan();
  const canEdit = can("events.edit");
  const router = useRouter();
  const [pending, start] = useTransition();
  const cancelled = r.status === "CANCELLED";

  const change = (fn: () => ReturnType<typeof setEventWebsiteAction>, done: string) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error(res.message);
      toast.success(done);
      router.refresh();
    });

  return (
    <li className={cn("flex flex-wrap items-start gap-x-5 gap-y-3 px-5 py-4", r.timing === "past" && "opacity-75")}>
      <div className="w-16 shrink-0 rounded-xl bg-secondary py-2 text-center" aria-hidden>
        <div className="text-2xl leading-none font-semibold text-primary tabular-nums">{r.startDate.slice(8, 10)}</div>
        <div className="mt-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{monthShort(r.startDate)}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={cn("text-lg font-semibold text-primary", cancelled && "line-through decoration-1")}>{r.title}</h2>
          {r.category ? <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-primary">{r.category}</span> : null}
          {cancelled ? <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive">Cancelled</span> : r.timing === "today" ? <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Happening now</span> : null}
          {r.showOnWebsite ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
              <Globe className="size-3" aria-hidden /> On the website
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">Not on the website</span>
          )}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="size-4" aria-hidden /> {dateRangeLabel(r.startDate, r.endDate)}
          </span>
          {r.startTime ? (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-4" aria-hidden /> {timeRangeLabel(r.startTime, r.endTime)}
            </span>
          ) : null}
          {placeLabel(r) ? (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-4" aria-hidden /> {placeLabel(r)}
            </span>
          ) : null}
        </p>
        {r.summary ? <p className="mt-1.5 text-sm">{r.summary}</p> : null}
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="mr-1 flex items-center gap-2 text-sm">
            <Switch
              checked={r.showOnWebsite}
              disabled={pending}
              aria-label={`Show ${r.title} on the website`}
              onCheckedChange={(on) => change(() => setEventWebsiteAction(r.id, on), on ? "Now on the website" : "Removed from the website")}
            />
            Website
          </label>
          <Button asChild variant="outline" size="sm">
            <Link href={`/events/${r.id}/edit`}>
              <Pencil aria-hidden /> Edit
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/events/${r.id}/content`}>
              <FileText aria-hidden /> Page
            </Link>
          </Button>
          <Button variant="outline" size="sm" disabled={pending} onClick={() => change(() => setEventCancelledAction(r.id, !cancelled), cancelled ? "Event reinstated" : "Event cancelled")}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : cancelled ? <RotateCcw aria-hidden /> : <Ban aria-hidden />}
            {cancelled ? "Reinstate" : "Cancel event"}
          </Button>
          <DeleteEvent id={r.id} title={r.title} />
        </div>
      ) : null}
    </li>
  );
}

function DeleteEvent({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const onDelete = () =>
    start(async () => {
      const r = await deleteEventAction(id);
      if (!r.ok) return void toast.error(r.message);
      setOpen(false);
      toast.success(`Event “${title}” deleted`);
      router.refresh();
    });
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" aria-label={`Delete ${title}`}>
          <Trash2 aria-hidden />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{title}”?</AlertDialogTitle>
          <AlertDialogDescription className="text-base">
            The event is removed for good, and it disappears from the Events page on the website. To keep a record and show people it is off, choose Cancel event instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep event</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              onDelete();
            }}
            disabled={pending}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            Yes, delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
