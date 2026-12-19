import type { Metadata } from "next";
import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EventCard } from "@/components/events/event-card";
import { Skeleton } from "@/components/ui/skeleton";
import { parseEventWhen, publicEvents, publicOrgName } from "@/lib/events-data";
import { moduleOn } from "@/lib/module-switches";
import { monthKey, monthName, type PublicEvent } from "@/lib/events/rules";
import { cn } from "@/lib/utils";

/**
 * The public Events page: every event that is switched on for the website, as cards like the MCCIA website's Events page
 * (poster, title, program tag, date, time, place, fee), with month tabs and filters. It needs no sign-in (proxy.ts lets
 * /website through) and shows exactly what the feed at /api/public/events carries, so the main website can link or embed
 * this page, or build its own page from the feed. Staff register events under Events in the ERP.
 */
export const metadata: Metadata = { title: { absolute: "Events" } };

type Filters = { when: "upcoming" | "past"; month: string; tag: string; place: string; free: boolean };

export default function PublicEventsPage({ searchParams }: PageProps<"/website/events">) {
  return (
    <main className="mx-auto max-w-7xl px-4 py-6 md:px-6 md:py-8">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Events searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** The address of this page with some of the filters changed ("" removes one). */
function link(f: Filters, change: Partial<Filters>) {
  const next = { ...f, ...change };
  const q = new URLSearchParams();
  if (next.when === "past") q.set("when", "past");
  if (next.month) q.set("month", next.month);
  if (next.tag) q.set("tag", next.tag);
  if (next.place) q.set("place", next.place);
  if (next.free) q.set("free", "1");
  const s = q.toString();
  return s ? `/website/events?${s}` : "/website/events";
}

async function Events({ searchParams }: { searchParams: PageProps<"/website/events">["searchParams"] }) {
  const sp = await searchParams;
  if (!(await moduleOn("events"))) notFound(); // Settings > Modules: Events switched off
  const f: Filters = {
    when: parseEventWhen(first(sp.when)) === "past" ? "past" : "upcoming",
    month: /^\d{4}-\d{2}$/.test(first(sp.month)) ? first(sp.month) : "",
    tag: first(sp.tag).slice(0, 60),
    place: first(sp.place).slice(0, 150),
    free: first(sp.free) === "1",
  };
  const [{ events: all }, org] = await Promise.all([publicEvents({ which: f.when, limit: 500 }), publicOrgName()]);

  // What can be filtered on comes from every event of this kind (so the tabs and lists do not disappear as you filter).
  const months = [...new Set(all.map((e) => monthKey(e.startDate)))].sort();
  if (f.when === "past") months.reverse();
  const tags = [...new Set(all.map((e) => e.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b));
  const places = [...new Set(all.map((e) => e.venue).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b));
  const shown: PublicEvent[] = all.filter(
    (e) => (!f.month || monthKey(e.startDate) === f.month) && (!f.tag || e.category?.toLowerCase() === f.tag.toLowerCase()) && (!f.place || e.venue?.toLowerCase() === f.place.toLowerCase()) && (!f.free || e.price === 0),
  );

  return (
    <>
      <nav aria-label="Months" className="mb-6 flex gap-x-7 gap-y-2 overflow-x-auto rounded-2xl bg-[#F1F8FC] px-6 py-4 text-base font-semibold whitespace-nowrap">
        <MonthTab href={link(f, { month: "" })} current={!f.month}>
          All months
        </MonthTab>
        {months.map((m) => (
          <MonthTab key={m} href={link(f, { month: m })} current={f.month === m}>
            {monthName(m)}
          </MonthTab>
        ))}
      </nav>

      <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <aside className="flex flex-col gap-5" aria-label="Filters">
          <section className="rounded-2xl bg-[#F1F8FC] p-5">
            <h2 className="text-lg font-bold tracking-wide text-[#00567A] uppercase">Filter by</h2>
            <details className="group mt-4" open={!!f.place}>
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-[#00567A]">
                <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden /> Hall location
              </summary>
              <ul className="mt-3 flex flex-col gap-2 pl-6">
                <FilterItem href={link(f, { place: "" })} on={!f.place}>
                  All halls
                </FilterItem>
                {places.map((p) => (
                  <FilterItem key={p} href={link(f, { place: p })} on={f.place.toLowerCase() === p.toLowerCase()}>
                    {p}
                  </FilterItem>
                ))}
              </ul>
            </details>
          </section>
          <section className="rounded-2xl bg-[#F1F8FC] p-5">
            <h2 className="text-lg font-bold tracking-wide text-[#00567A] uppercase">Program tags</h2>
            <ul className="mt-4 flex flex-col gap-3">
              <FilterItem href={link(f, { tag: "", free: false })} on={!f.tag && !f.free}>
                All Programs
              </FilterItem>
              <FilterItem href={link(f, { free: !f.free })} on={f.free}>
                Free
              </FilterItem>
              {tags.map((t) => (
                <FilterItem key={t} href={link(f, { tag: t })} on={f.tag.toLowerCase() === t.toLowerCase()}>
                  {t}
                </FilterItem>
              ))}
            </ul>
          </section>
        </aside>

        <section aria-label="Events">
          {org ? <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">{org}</p> : null}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h1 className="border-b-4 border-[#393185] bg-gradient-to-b from-[#393185] to-[#0090CC] bg-clip-text pb-2 text-4xl font-bold tracking-wide text-transparent uppercase">Events</h1>
            <nav aria-label="Which events" className="flex gap-2 pb-2">
              <WhenTab href={link(f, { when: "upcoming", month: "" })} current={f.when === "upcoming"}>
                Upcoming
              </WhenTab>
              <WhenTab href={link(f, { when: "past", month: "" })} current={f.when === "past"}>
                Past events
              </WhenTab>
            </nav>
          </div>
          {shown.length ? (
            <ul className="mt-8 grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((e) => (
                <li key={e.id} className="min-w-0">
                  <EventCard event={e} href={`/website/events/${e.slug}`} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-8 rounded-2xl border border-dashed bg-card px-6 py-14 text-center text-muted-foreground">
              {all.length
                ? "No events match these filters."
                : f.when === "upcoming"
                  ? "No upcoming events right now. Please check back soon."
                  : "No past events to show."}
            </p>
          )}
        </section>
      </div>
    </>
  );
}

function MonthTab({ href, current, children }: { href: string; current: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={cn("border-b-2 pb-1", current ? "border-[#393185] text-[#393185]" : "border-transparent text-[#00567A] hover:text-[#393185]")}>
      {children}
    </Link>
  );
}

function FilterItem({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href} aria-current={on ? "true" : undefined} className="flex items-center gap-3 text-base text-[#00567A] hover:underline">
        <span className={cn("grid size-4 shrink-0 place-items-center rounded-sm border", on ? "border-[#393185] bg-[#393185] text-white" : "border-slate-400 bg-white")}>
          {on ? <Check className="size-3" aria-hidden /> : null}
        </span>
        <span className={cn(on && "font-semibold")}>{children}</span>
      </Link>
    </li>
  );
}

function WhenTab({ href, current, children }: { href: string; current: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn("rounded-full border px-4 py-1.5 text-sm font-medium", current ? "border-[#393185] bg-[#393185] text-white" : "bg-white text-[#00567A] hover:text-[#393185]")}
    >
      {children}
    </Link>
  );
}
