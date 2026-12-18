"use client";

import { CalendarPlus, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { setVenueDaysAction } from "@/lib/actions/venues";
import { formatDate } from "@/lib/format";
import { parseRupees } from "@/lib/money-input";
import { formatINRShort } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { BOOKING_STATUS } from "@/lib/venues/booking-rules";
import { addDaysTo, DAY_STATUS, rupeesText, STAFF_STATUSES, type StaffStatus } from "@/lib/venues/rules";
import { freeSlots, slotLabel } from "@/lib/venues/slots";
import type { CalendarCell, CalendarHall, TimelineBar, VenueTimeline } from "@/lib/venues-data";
import { StatusBadge, useParamPatch } from "./booking-bits";

/** The controls for one date of one hall: block it, hold it for our own use, give it its own price, or book it. Opened from the calendar. */
const STATUS_CHOICE: Record<StaffStatus, { label: string; help: string }> = {
  OPEN: { label: "Free", help: "Visitors and staff can book it." },
  BLOCKED: { label: "Blocked", help: "Not available, e.g. maintenance. Shown as unavailable on the website." },
  STAFF_HOLD: { label: "Staff hold", help: "Kept for our own event. Shown as unavailable on the website." },
};

export function DayDialog({ hall, date, cell, slots, canEdit, canBook, today, onBook, onOpenBooking, onClose }: { hall: CalendarHall; date: string; cell: CalendarCell; slots: TimelineBar[]; canEdit: boolean; canBook: boolean; today: string; onBook: () => void; onOpenBooking: (id: string) => void; onClose: () => void }) {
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

        {slots.length ? <SlotList hall={hall} slots={slots} onOpenBooking={onOpenBooking} /> : null}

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
              <CalendarPlus aria-hidden /> {hourly ? "Book a time on this date" : "Book this date"}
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

/** An hourly hall: the bookings that share this date, each with its time, and the time that is still free. */
function SlotList({ hall, slots, onOpenBooking }: { hall: CalendarHall; slots: TimelineBar[]; onOpenBooking: (id: string) => void }) {
  const times = slots.filter((b) => b.startTime && b.endTime).map((b) => ({ from: b.startTime!, to: b.endTime! }));
  const free = freeSlots({ from: hall.openFrom, to: hall.openTo }, times);
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
      <p className="text-base font-medium">Booked on this date</p>
      <ul className="flex flex-col gap-1.5">
        {slots.map((b) => (
          <li key={b.id}>
            <button type="button" onClick={() => onOpenBooking(b.id)} className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-card p-2 text-left hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" title={BOOKING_STATUS[b.status].help}>
              <span className="font-medium">{b.startTime && b.endTime ? slotLabel(b.startTime, b.endTime) : "Whole day"}</span>
              <span className="min-w-0 flex-1 truncate">{b.companyName} · {b.bookingNo}</span>
              <StatusBadge status={b.status} className="text-xs" />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">{free.length ? `Still free: ${free.map((f) => slotLabel(f.from, f.to)).join(", ")}` : "Nothing is free on this date."}</p>
    </div>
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

export type PickedDate = { hall: CalendarHall; date: string };

/**
 * What picking a date on the calendar does: a date held by a booking opens that booking; any other date opens its
 * controls (block, hold, price, book). Render `dialog` somewhere in the page.
 */
export function useDayDialog(data: VenueTimeline, onOpenBooking: (id: string) => void) {
  const { set: patch } = useParamPatch();
  const [open, setOpen] = useState<PickedDate | null>(null);
  const pick = (p: PickedDate) => {
    const held = data.cells[`${p.hall.id}|${p.date}`]?.booking;
    if (held) onOpenBooking(held.id);
    else setOpen(p);
  };
  const dialog = open ? (
    <DayDialog
      key={`${open.hall.id}|${open.date}`}
      hall={open.hall}
      date={open.date}
      cell={data.cells[`${open.hall.id}|${open.date}`]}
      slots={open.hall.pricingMode === "hourly" ? (data.bars[open.hall.id] ?? []).filter((b) => b.eventStart <= open.date && b.eventEnd >= open.date) : []}
      onOpenBooking={(id) => {
        setOpen(null);
        onOpenBooking(id);
      }}
      canEdit={data.canEdit}
      canBook={data.canBook}
      today={data.today}
      onBook={() => {
        setOpen(null);
        patch({ book: "1", bookHall: open.hall.slug, bookDate: open.date }, true);
      }}
      onClose={() => setOpen(null)}
    />
  ) : null;
  return { pick, dialog };
}
