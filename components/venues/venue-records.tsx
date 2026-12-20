"use client";

import { CalendarPlus } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { cn } from "@/lib/utils";
import type { BookingRow } from "@/lib/venue-bookings-data";
import { PAY_STATUS } from "@/lib/venues/home-rules";
import { dateRange, rupees, StatusBadge } from "./booking-bits";

const bookedOn = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso));

function PayBadge({ status, className }: { status: BookingRow["payStatus"]; className?: string }) {
  const s = PAY_STATUS[status];
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium whitespace-nowrap", s.cls, className)} title={s.help}>
      {s.label}
    </span>
  );
}

/** One date, or "start" over "to end" so a long range does not widen the table. */
function EventDates({ start, end }: { start: string; end: string }) {
  if (start === end) return <span className="whitespace-nowrap">{dateRange(start, end)}</span>;
  const [a, b] = dateRange(start, end).split(" to ");
  return (
    <span className="whitespace-nowrap">
      {a}
      <span className="block text-muted-foreground">to {b}</span>
    </span>
  );
}

/** The records under the calendar: the bookings that match the filters, newest booking first. */
export function VenueRecords({ rows, filtered, onOpen }: { rows: BookingRow[]; filtered: boolean; onOpen: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={CalendarPlus} title={filtered ? "No bookings match" : "No bookings yet"} description={filtered ? "Try other filters." : "Bookings from the website and those made by staff show here."} />;
  return (
    <>
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-col gap-1 rounded-xl border bg-card p-3 text-left">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 font-medium text-primary wrap-anywhere">{r.companyName}</span>
                <StatusBadge status={r.status} className="text-xs" />
              </span>
              <span className="text-sm">
                {r.hallName} · {dateRange(r.eventStart, r.eventEnd)}
              </span>
              <span className="text-sm text-muted-foreground">
                {r.bookingNo} · booked {bookedOn(r.createdAt)}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <PayBadge status={r.payStatus} className="text-xs" />
                <span className="tabular-nums text-muted-foreground">
                  {rupees(r.paidPaise)} of {rupees(r.totalPaise)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-left">
            <tr>
              {["Registration no.", "Company", "Hall and event", "Event dates", "Booked on", "Status", "Payment", "Paid / total"].map((h) => (
                <th key={h} scope="col" className={cn("px-3 py-2.5 font-medium whitespace-nowrap", h === "Paid / total" && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t align-top hover:bg-secondary/60" onClick={() => onOpen(r.id)}>
                <td className="px-3 py-2.5">
                  <button type="button" className="font-medium whitespace-nowrap text-primary hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>
                    {r.bookingNo}
                  </button>
                </td>
                <td className="min-w-36 px-3 py-2.5">
                  <span className="font-medium">{r.companyName}</span>
                  <span className="block text-muted-foreground">{r.contactName}</span>
                </td>
                <td className="min-w-36 px-3 py-2.5">
                  {r.hallName}
                  <span className="block max-w-48 truncate text-muted-foreground" title={r.eventName}>
                    {r.eventName}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <EventDates start={r.eventStart} end={r.eventEnd} />
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{bookedOn(r.createdAt)}</td>
                <td className="max-w-40 px-3 py-2.5">
                  <StatusBadge status={r.status} className="rounded-xl text-center leading-tight whitespace-normal" />
                </td>
                <td className="px-3 py-2.5">
                  <PayBadge status={r.payStatus} />
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                  {rupees(r.paidPaise)}
                  <span className="block text-muted-foreground">of {rupees(r.totalPaise)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
