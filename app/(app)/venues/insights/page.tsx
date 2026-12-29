import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { InsightsFilters } from "@/components/inventory/insights-filters";
import { LabelBars } from "@/components/planning/insights-charts";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { outcomeRows, receivedLine, rupees } from "@/lib/venues/insight-charts";
import { getVenueInsights, venueInsightFilters, type VenueInsights } from "@/lib/venue-insights";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Venue insights" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function Page({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Venue insights" description="How full each hall was, the money received, and how bookings ended." />
      <Suspense fallback={<Skeleton className="h-[40rem] rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
const SOURCE: Record<string, string> = { WEBSITE: "From the website", STAFF: "Made by staff" };

async function Body({ searchParams }: { searchParams: Sp }) {
  const f = await venueInsightFilters(await searchParams);
  const d = await getVenueInsights(f);
  return (
    <>
      <InsightsFilters from={f.from} to={f.to} dept={null} departments={[]} periods="planning" deptSlot={<span />} />
      <p className="-mt-2 mb-4 text-sm text-muted-foreground">
        {formatDate(d.from)} to {formatDate(d.to)} ({plural(d.span, "day")}).
      </p>
      <div className="flex flex-col gap-6">
        <Section title="How full each hall was" why="Days each hall was taken by a booking in these dates, out of all the days. Set-up and dismantling days of an exhibition count, because nobody else can use the hall then. Hall A, Hall B and Hall A + B share one floor, so a day booked on one of them counts for each hall it takes.">
          <LabelBars
            label="Days booked, per hall"
            rows={d.use.map((h) => ({
              key: h.id,
              name: h.name,
              value: h.booked,
              text: `${Math.round(h.usePct)}% · ${plural(h.booked, "day")}`,
              sub: [h.held ? `${plural(h.held, "day")} held, not yet paid` : "", h.blocked ? `${plural(h.blocked, "day")} blocked or kept by staff` : ""].filter(Boolean).join(" · ") || undefined,
            }))}
          />
        </Section>

        <Section title="Money received" why="Payments received in these dates (online and recorded by the team), and refunds paid back. The security deposit is included when it was paid, and shows as a refund when it went back.">
          {d.months.length ? (
            <>
              <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Figure label="Received" value={rupees(d.totals.receivedPaise)} />
                <Figure label="Of which online" value={rupees(d.totals.onlinePaise)} />
                <Figure label="Refunded" value={rupees(d.totals.refundedPaise)} />
              </div>
              <div className="mb-4">
                <TrendChart title="Money received, per month" unit="received" fmt="rupees" points={receivedLine(d.months, d.from, d.to)} />
              </div>
              <LabelBars
                label="Money received, per month"
                rows={d.months.map((m) => ({
                  key: m.month,
                  name: monthLabel(m.month),
                  value: m.receivedPaise,
                  text: rupees(m.receivedPaise),
                  sub: m.refundedPaise ? `${rupees(m.refundedPaise)} refunded` : undefined,
                }))}
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No money received or refunded in these dates.</p>
          )}
        </Section>

        <Section title="How bookings ended" why="Bookings made in these dates, by where they came from. Booked: paid in full or an advance paid. Still open: waiting for payment or approval. Lapsed: the hold or payment window ran out, the payment failed, or someone else paid for the dates first.">
          {d.sources.length ? (
            <Outcomes d={d} />
          ) : (
            <p className="text-sm text-muted-foreground">
              No bookings were made in these dates. <Link className="underline" href="/venues/bookings">See all bookings</Link>
            </p>
          )}
        </Section>

        <Section title="Pencil holds" why="Pay-later and part-payment bookings from the website, and holds made by staff, made in these dates: how many turned into bookings.">
          {d.pencils.made ? (
            <p className="text-sm">
              {plural(d.pencils.made, "pencil hold")}: <strong>{d.pencils.paid.toLocaleString("en-IN")} paid</strong> ({Math.round((d.pencils.paid / d.pencils.made) * 100)}%), {d.pencils.lapsed.toLocaleString("en-IN")} ran out or were taken over, {d.pencils.open.toLocaleString("en-IN")} still held.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No pencil holds were made in these dates.</p>
          )}
        </Section>
      </div>
    </>
  );
}

function Outcomes({ d }: { d: VenueInsights }) {
  const chart = outcomeRows(d.sources);
  const head = ["", "Made", "Booked", "Still open", "Declined", "Cancelled", "Lapsed", "Value booked"];
  return (
    <div className="flex flex-col gap-4">
      <BreakdownChart title="How bookings ended" unit="bookings" rows={chart} kind="donut" />
      <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={h || "src"} className={cn("px-2 py-2 font-medium", i ? "text-right" : "text-left")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.sources.map((s) => (
            <tr key={s.source} className="border-b last:border-0">
              <td className="px-2 py-2">{SOURCE[s.source] ?? s.source}</td>
              {[s.made, s.booked, s.open, s.declined, s.cancelled, s.lapsed].map((n, i) => (
                <td key={i} className="px-2 py-2 text-right tabular-nums">
                  {n.toLocaleString("en-IN")}
                </td>
              ))}
              <td className="px-2 py-2 text-right tabular-nums">{rupees(s.valuePaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-secondary px-4 py-3">
      <div className="text-xl font-semibold tabular-nums text-primary">{value}</div>
      <div className="text-sm text-muted-foreground">{label}</div>
    </div>
  );
}

function Section({ title, why, children }: { title: string; why: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="mb-4 min-w-0">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{why}</p>
      </div>
      {children}
    </section>
  );
}
