"use client";

import { CalendarPlus, ChevronLeft, ChevronRight, Globe, Loader2, Tag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { setVenueDaysAction } from "@/lib/actions/venues";
import { formatDate } from "@/lib/format";
import { parseRupees } from "@/lib/money-input";
import { formatINRShort } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { addDaysTo, DAY_STATUS, rupeesText, shiftMonth, STAFF_STATUSES, type DayStatus, type StaffStatus } from "@/lib/venues/rules";
import type { CalendarCell, CalendarHall, VenueCalendar } from "@/lib/venues-data";
import { useParamPatch } from "./booking-bits";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ALL = "all";

const dt = (d: string) => new Date(`${d}T00:00:00Z`);
const monthTitle = (d: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(dt(d));
const dayNum = (d: string) => Number(d.slice(8));
const shortDay = (d: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(dt(d));

/** ₹2,600 / ₹45k / ₹5 L: short enough for a calendar cell. */
function cellPrice(p: number | null) {
  if (p == null) return "";
  const r = p / 100;
  if (r >= 100000) return `₹${+(r / 100000).toFixed(1)} L`;
  if (r >= 10000) return `₹${Math.round(r / 1000)}k`;
  return formatINRShort(p);
}

export function VenueCalendarView({ data }: { data: VenueCalendar }) {
  const router = useRouter();
  const [open, setOpenDay] = useState<{ hall: CalendarHall; date: string } | null>(null);
  const { set: patch } = useParamPatch();
  // A date a booking holds opens the booking; any other date opens the day's controls.
  const setOpen = (o: { hall: CalendarHall; date: string }) => {
    const b = data.cells[`${o.hall.id}|${o.date}`]?.booking;
    if (b) patch({ booking: b.id }, true);
    else setOpenDay(o);
  };
  const hallParam = data.hall?.slug ?? ALL;
  const href = (p: { hall?: string; view?: string; date?: string }) => {
    const q = new URLSearchParams();
    const hall = p.hall ?? hallParam;
    if (hall !== ALL) q.set("hall", hall);
    const view = p.view ?? data.view;
    if (hall !== ALL && view === "week") q.set("view", "week");
    q.set("date", p.date ?? data.date);
    return `/venues?${q.toString()}`;
  };
  const step = data.view === "month" ? { prev: shiftMonth(data.date, -1), next: shiftMonth(data.date, 1) } : { prev: addDaysTo(data.days[0], -7), next: addDaysTo(data.days[0], 7) };
  const title = data.view === "month" ? monthTitle(data.date) : `${formatDate(data.days[0])} – ${formatDate(data.days[6])}`;

  if (!data.allHalls.length)
    return (
      <p className="rounded-2xl border bg-card p-6 text-base text-muted-foreground">
        No halls are set up yet. {data.canEdit ? <Link className="font-medium text-primary underline" href="/venues/halls">Add a hall</Link> : "Ask your venue manager to add them."}
      </p>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-64">
          <Field label="Hall">
            {(p) => (
              <Select value={hallParam} onValueChange={(v) => router.push(href({ hall: v, view: v === ALL ? "week" : "month" }))}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All halls (week)</SelectItem>
                  {data.allHalls.map((h) => (
                    <SelectItem key={h.slug} value={h.slug}>
                      {h.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        {data.hall ? (
          <div className="flex rounded-xl bg-secondary p-1" role="group" aria-label="Show">
            {(["month", "week"] as const).map((v) => (
              <Link key={v} href={href({ view: v })} aria-current={data.view === v ? "true" : undefined} className={cn("flex h-9 items-center rounded-lg px-3.5 text-sm font-medium", data.view === v ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}>
                {v === "month" ? "Month" : "Week"}
              </Link>
            ))}
          </div>
        ) : null}
        <div className="flex items-center gap-1 sm:ml-auto">
          <Button asChild variant="outline" size="icon" aria-label={data.view === "month" ? "Previous month" : "Previous week"}>
            <Link href={href({ date: step.prev })}>
              <ChevronLeft aria-hidden />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={href({ date: data.today })}>Today</Link>
          </Button>
          <Button asChild variant="outline" size="icon" aria-label={data.view === "month" ? "Next month" : "Next week"}>
            <Link href={href({ date: step.next })}>
              <ChevronRight aria-hidden />
            </Link>
          </Button>
        </div>
      </div>

      <h2 className="text-lg font-semibold text-primary">{title}</h2>
      <Legend />

      {data.hall && data.view === "month" ? (
        <MonthGrid data={data} hall={data.hall} onPick={(date) => setOpen({ hall: data.hall!, date })} />
      ) : (
        <WeekRows data={data} onPick={(hall, date) => setOpen({ hall, date })} />
      )}

      {data.hall ? <HallNote hall={data.hall} /> : null}
      {data.canEdit || data.canBook ? <p className="text-sm text-muted-foreground">Pick a free date from today on to {data.canBook ? "book it, " : ""}{data.canEdit ? "block it, hold it for our own use, or give it its own price" : ""}. Pick a booked date to open its booking.</p> : null}

      {open ? <DayDialog key={`${open.hall.id}|${open.date}`} hall={open.hall} date={open.date} cell={data.cells[`${open.hall.id}|${open.date}`]} canEdit={data.canEdit} today={data.today} canBook={data.canBook} onBook={() => {
            setOpenDay(null);
            patch({ book: "1", bookHall: open.hall.slug, bookDate: open.date }, true);
          }} onClose={() => setOpenDay(null)} /> : null}
    </div>
  );
}

function Legend() {
  const shown: DayStatus[] = ["OPEN", "PENCILLED", "HELD", "BOOKED", "BLOCKED", "STAFF_HOLD"];
  return (
    <ul className="flex flex-wrap gap-2 text-sm" aria-label="Colours">
      {shown.map((s) => (
        <li key={s} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5", DAY_STATUS[s].cls)} title={DAY_STATUS[s].help}>
          {DAY_STATUS[s].label}
        </li>
      ))}
      <li className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-muted-foreground">
        <Tag className="size-3.5" aria-hidden /> Own price that day
      </li>
    </ul>
  );
}

function HallNote({ hall }: { hall: CalendarHall }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      {hall.pricingMode === "hourly" ? `Priced by duration: ${hall.hourlyTiers.map((t) => `${t.hours} h ${formatINRShort(t.pricePaise)}`).join(", ")}. A booking still takes the whole date.` : hall.hallType === "exhibition" ? `Event day ${formatINRShort(hall.dayPricePaise)}, set-up day ${formatINRShort(hall.setupDayPricePaise)} (one before and one after each event).` : `Day rate ${formatINRShort(hall.dayPricePaise)}.`}
      {hall.rateNote ? <span>({hall.rateNote})</span> : null}
      {!hall.showOnWebsite ? (
        <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5">
          <Globe className="size-3.5" aria-hidden /> Not shown on the website
        </span>
      ) : null}
    </p>
  );
}

function Cell({ cell, date, today, canEdit, label, onPick, faded }: { cell: CalendarCell; date: string; today: string; canEdit: boolean; label: string; onPick: () => void; faded?: boolean }) {
  const s = DAY_STATUS[cell.status];
  const past = date < today;
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`${label}: ${s.label}${cell.booking ? `, ${cell.booking.bookingNo} ${cell.booking.companyName}` : ""}${cell.reason ? `, ${cell.reason}` : ""}${cell.fromPaise != null ? `, from ${formatINRShort(cell.fromPaise)}` : ""}`}
      className={cn(
        "flex min-h-16 min-w-0 flex-col items-start gap-0.5 rounded-lg border p-1.5 text-left text-xs transition sm:min-h-20 sm:p-2 sm:text-sm",
        s.cls,
        (past || faded) && "opacity-50",
        date === today && "ring-2 ring-primary",
        (canEdit && !past) || cell.booking ? "hover:border-primary" : "cursor-default",
      )}
    >
      <span className="font-semibold">{dayNum(date)}</span>
      <span className="w-full truncate">{cell.status === "OPEN" ? "" : s.label}</span>
      {cell.booking ? <span className="hidden w-full truncate text-xs sm:block">{cell.booking.companyName}</span> : null}
      <span className="mt-auto hidden w-full items-center gap-1 truncate text-muted-foreground sm:flex">
        {cell.overridden ? <Tag className="size-3 shrink-0" aria-hidden /> : null}
        {cellPrice(cell.fromPaise)}
      </span>
    </button>
  );
}

function MonthGrid({ data, hall, onPick }: { data: VenueCalendar; hall: CalendarHall; onPick: (date: string) => void }) {
  return (
    <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
      {WEEKDAYS.map((w) => (
        <div key={w} className="px-1 text-xs font-medium text-muted-foreground sm:text-sm">
          {w}
        </div>
      ))}
      {data.days.map((d) => (
        <Cell key={d} cell={data.cells[`${hall.id}|${d}`]} date={d} today={data.today} canEdit={data.canEdit} label={formatDate(d)} onPick={() => onPick(d)} faded={!!data.month && (d < data.month.first || d > data.month.last)} />
      ))}
    </div>
  );
}

function WeekRows({ data, onPick }: { data: VenueCalendar; onPick: (hall: CalendarHall, date: string) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {data.days.map((d) => (
          <div key={d} className={cn("px-1 text-xs font-medium sm:text-sm", d === data.today ? "text-primary" : "text-muted-foreground")}>
            {shortDay(d)}
          </div>
        ))}
      </div>
      {data.halls.map((h) => (
        <section key={h.id} aria-label={h.name} className="flex flex-col gap-1.5">
          <h3 className="flex flex-wrap items-center gap-2 text-base font-medium text-primary">
            <Link href={`/venues?hall=${h.slug}&date=${data.date}`} className="hover:underline">
              {h.name}
            </Link>
            {!h.showOnWebsite ? <span className="text-sm font-normal text-muted-foreground">(not on the website)</span> : null}
          </h3>
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {data.days.map((d) => (
              <Cell key={d} cell={data.cells[`${h.id}|${d}`]} date={d} today={data.today} canEdit={data.canEdit} label={`${h.name}, ${formatDate(d)}`} onPick={() => onPick(h, d)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const STATUS_CHOICE: Record<StaffStatus, { label: string; help: string }> = {
  OPEN: { label: "Free", help: "Visitors and staff can book it." },
  BLOCKED: { label: "Blocked", help: "Not available, e.g. maintenance. Shown as unavailable on the website." },
  STAFF_HOLD: { label: "Staff hold", help: "Kept for our own event. Shown as unavailable on the website." },
};

function DayDialog({ hall, date, cell, canEdit, canBook, today, onBook, onClose }: { hall: CalendarHall; date: string; cell: CalendarCell; canEdit: boolean; canBook: boolean; today: string; onBook: () => void; onClose: () => void }) {
  const router = useRouter();
  const [saving, start] = useTransition();
  const booked = !(STAFF_STATUSES as readonly string[]).includes(cell.status);
  const editable = canEdit && date >= today && !booked && !cell.via;
  const hourly = hall.pricingMode === "hourly";
  const [status, setStatus] = useState<StaffStatus>(booked ? "OPEN" : (cell.status as StaffStatus));
  const [reason, setReason] = useState(cell.reason ?? "");
  const [until, setUntil] = useState("");
  const [dayPrice, setDayPrice] = useState(cell.overridden && !hourly ? rupeesText(cell.dayPaise) : "");
  const [tiers, setTiers] = useState<Record<number, string>>(() => Object.fromEntries(hall.hourlyTiers.map((t) => [t.hours, cell.overridden ? rupeesText(cell.tiers.find((x) => x.hours === t.hours)?.pricePaise) : ""])));
  const [priceNote, setPriceNote] = useState(cell.priceNote ?? "");
  const [error, setError] = useState<{ field: string; message: string } | null>(null);

  const save = () => {
    setError(null);
    if (until && (until < date || until > addDaysTo(date, 61))) return setError({ field: "until", message: "Pick an end date on or after this date, within 2 months." });
    let pricePaise: number | null = null;
    if (!hourly && dayPrice.trim()) {
      pricePaise = parseRupees(dayPrice);
      if (pricePaise == null) return setError({ field: "price", message: "Enter the price in rupees, e.g. 4,50,000." });
    }
    const tierPrices: { hours: number; pricePaise: number }[] = [];
    if (hourly) {
      for (const t of hall.hourlyTiers) {
        const v = tiers[t.hours]?.trim();
        if (!v) continue;
        const p = parseRupees(v);
        if (p == null) return setError({ field: `tier-${t.hours}`, message: "Enter the price in rupees, e.g. 3,000." });
        tierPrices.push({ hours: t.hours, pricePaise: p });
      }
    }
    const dates: string[] = [];
    for (let d = date; d <= (until || date); d = addDaysTo(d, 1)) dates.push(d);
    start(async () => {
      const r = await setVenueDaysAction({ hallId: hall.id, dates, status, reason, pricePaise, tierPrices: hourly ? tierPrices : null, priceNote });
      if (!r.ok) return void toast.error(r.message);
      if (r.skipped.length) toast.warning(r.message);
      else toast.success(r.message);
      onClose();
      router.refresh();
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {hall.name}, {formatDate(date)}
          </DialogTitle>
          <DialogDescription>
            {DAY_STATUS[cell.status].label}
            {cell.reason ? `: ${cell.reason}` : ""}
            {cell.updatedBy && cell.status !== "OPEN" ? ` (set by ${cell.updatedBy})` : ""}
          </DialogDescription>
        </DialogHeader>

        <PriceLines hall={hall} cell={cell} />

        {cell.via ? (
          <p className="text-base">This date is taken on the {cell.via}, which shares this floor, so it can&apos;t be booked here. Change it from the {cell.via}.</p>
        ) : booked ? (
          <p className="text-base">A booking holds this date. It can be changed from the booking.</p>
        ) : !editable ? (
          <p className="text-base text-muted-foreground">{date < today ? "This date has passed." : "Only people who manage the halls can change dates."}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-base font-medium">This date is</legend>
              <RadioGroup value={status} onValueChange={(v) => setStatus(v as StaffStatus)} className="gap-2">
                {STAFF_STATUSES.map((s) => (
                  <label key={s} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3", status === s && "border-primary bg-secondary")}>
                    <RadioGroupItem value={s} className="mt-0.5" />
                    <span>
                      <span className="block text-base font-medium">{STATUS_CHOICE[s].label}</span>
                      <span className="block text-sm text-muted-foreground">{STATUS_CHOICE[s].help}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
            {status !== "OPEN" ? (
              <Field label={status === "BLOCKED" ? "Reason" : "What it's for"} required helper={status === "BLOCKED" ? "e.g. AC maintenance" : "e.g. ACDRI annual meet"}>
                {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />}
              </Field>
            ) : null}

            <div className="flex flex-col gap-3 rounded-xl border p-3">
              <p className="text-base font-medium">Price for this date</p>
              {hourly ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {hall.hourlyTiers.map((t) => (
                    <Field key={t.hours} label={`${t.hours} hours (₹)`} optional helper={`Usual ${formatINRShort(t.pricePaise)}`} error={error?.field === `tier-${t.hours}` ? error.message : undefined}>
                      {(p) => <Input {...p} inputMode="decimal" value={tiers[t.hours] ?? ""} placeholder={rupeesText(t.pricePaise)} onChange={(e) => setTiers((x) => ({ ...x, [t.hours]: e.target.value }))} />}
                    </Field>
                  ))}
                </div>
              ) : (
                <Field label={hall.hallType === "exhibition" ? "Event-day rate (₹)" : "Day rate (₹)"} optional helper={`Usual ${formatINRShort(hall.dayPricePaise)}. Leave empty for the usual price.`} error={error?.field === "price" ? error.message : undefined}>
                  {(p) => <Input {...p} inputMode="decimal" value={dayPrice} placeholder={rupeesText(hall.dayPricePaise)} onChange={(e) => setDayPrice(e.target.value)} />}
                </Field>
              )}
              <Field label="Note on the price" optional helper="e.g. Weekend rate">
                {(p) => <Input {...p} value={priceNote} onChange={(e) => setPriceNote(e.target.value)} maxLength={120} />}
              </Field>
            </div>

            <Field label="Until" optional helper="Do the same for every date up to this one (up to 2 months). Dates with a booking are left alone." error={error?.field === "until" ? error.message : undefined}>
              {(p) => <Input {...p} type="date" min={date} max={addDaysTo(date, 61)} value={until} onChange={(e) => setUntil(e.target.value)} />}
            </Field>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {editable ? "Cancel" : "Close"}
          </Button>
          {canBook && cell.status === "OPEN" && !cell.via && date >= today ? (
            <Button variant="outline" onClick={onBook}>
              <CalendarPlus aria-hidden /> Book this date
            </Button>
          ) : null}
          {editable ? (
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} Save
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PriceLines({ hall, cell }: { hall: CalendarHall; cell: CalendarCell }) {
  const lines =
    hall.pricingMode === "hourly"
      ? cell.tiers.map((t) => `${t.hours} hours: ${formatINRShort(t.pricePaise)}`)
      : hall.hallType === "exhibition"
        ? [`Event day: ${formatINRShort(cell.dayPaise)}`, `Set-up day: ${formatINRShort(hall.setupDayPricePaise)}`]
        : [`Day: ${formatINRShort(cell.dayPaise)}`];
  return (
    <div className="rounded-xl bg-secondary p-3 text-sm">
      <p className="font-medium">{cell.overridden ? "This date's own price" : "Usual price"}{cell.priceNote ? ` (${cell.priceNote})` : ""}, before GST</p>
      <p className="text-muted-foreground">{lines.join(" · ")}</p>
    </div>
  );
}
