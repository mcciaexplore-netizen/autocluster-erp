"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { checkRangeAction, createStaffBookingAction, loadBookingFormHalls } from "@/lib/actions/venue-bookings";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { BookingFormHall } from "@/lib/venue-bookings-data";
import { DAY_STATUS, isDate, type DayStatus } from "@/lib/venues/rules";
import { freeSlots, fromMin, isSlotHall, lengthText, slotLabel, timeLabel, toMin } from "@/lib/venues/slots";
import { rupees } from "./booking-bits";
import { typedNumber } from "@/lib/quotes/strict-number";

type Check = Awaited<ReturnType<typeof checkRangeAction>> extends infer R ? (R extends { ok: true; check: infer C } ? C : never) : never;

/** The end of a slot that starts here, when staff haven't chosen one: the hall's shortest duration (or the closing time, if that comes first). */
const defaultEnd = (h: BookingFormHall, start: string) => {
  const shortest = Math.min(...h.hourlyTiers.map((t) => t.hours * 60), 120);
  return fromMin(Math.min(toMin(start) + shortest, toMin(h.openTo)));
};

/**
 * A phone or walk-in booking. It is a request: its dates (or time slot) are held while an Admin approves it. An hourly hall is booked for a time slot
 * (from and to times; other bookings can share the date as long as the times don't overlap). Payments are recorded on the
 * booking once it is approved. If a meal is included, staff are taken to Meal management once the booking is made.
 */
export function StaffBookingDialog({ hallSlug, date, onClose, onBooked }: { hallSlug: string | null; date: string | null; onClose: () => void; onBooked: (id: string) => void }) {
  const router = useRouter();
  const today = todayInIndia();
  const [halls, setHalls] = useState<BookingFormHall[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hallId, setHallId] = useState("");
  const [start, setStart] = useState(isDate(date) && date >= today ? date : today);
  const [end, setEnd] = useState(isDate(date) && date >= today ? date : today);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [meal, setMeal] = useState<"yes" | "no">("no");
  // Stage A7: a hall with a second (exhibition) day rate lets the booking pick one of the two.
  const [rateKind, setRateKind] = useState<"STANDARD" | "EXHIBITION">("STANDARD");
  const [canOpenMeals, setCanOpenMeals] = useState(false);
  const [f, setF] = useState({ companyName: "", gstin: "", contactName: "", phone: "", email: "", eventName: "", layout: "", guests: "", needs: "", notes: "" });
  const [check, setCheck] = useState<Check | null>(null);
  const [saving, startSave] = useTransition();
  const hall = halls?.find((h) => h.id === hallId) ?? null;

  useEffect(() => {
    loadBookingFormHalls().then((r) => {
      if (!r.ok) return setLoadError(r.message);
      setHalls(r.halls);
      setCanOpenMeals(r.canOpenMeals);
      const h = r.halls.find((x) => x.slug === hallSlug) ?? r.halls[0];
      if (h) {
        setHallId(h.id);
        setStartTime(h.openFrom);
        setEndTime(defaultEnd(h, h.openFrom));
      }
    });
  }, [hallSlug]);

  const slot = !!hall && isSlotHall(hall);
  const hasExhibitionRate = !!hall && hall.exhibitionDayPricePaise != null;
  const chosenRate = hasExhibitionRate ? rateKind : "STANDARD";

  useEffect(() => {
    if (!hall || !isDate(start) || !isDate(end)) return;
    let live = true;
    const t = setTimeout(() => {
      checkRangeAction(hall.id, start, end, null, slot ? startTime || null : null, slot ? endTime || null : null, chosenRate).then((r) => {
        if (live && r.ok) setCheck(r.check);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [hall, slot, start, end, startTime, endTime, chosenRate]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = () => {
    if (!hall) return;
    const guests = f.guests.trim() ? typedNumber(f.guests) : null;
    if (guests !== null && !(guests >= 1)) return void toast.error("Please enter the number of guests as a whole number, or leave it empty.");
    startSave(async () => {
      const r = await createStaffBookingAction({
        hallId: hall.id,
        eventStart: start,
        eventEnd: end,
        rateKind: chosenRate,
        tierHours: null,
        startTime: slot ? startTime : null,
        endTime: slot ? endTime : null,
        mealIncluded: meal === "yes",
        customerId: null,
        companyName: f.companyName,
        gstin: f.gstin.trim().toUpperCase(),
        contactName: f.contactName,
        email: f.email,
        phone: f.phone,
        eventName: f.eventName,
        layout: f.layout,
        guests,
        needs: f.needs,
        notes: f.notes,
      });
      if (!r.ok) return void toast.error(r.message);
      router.refresh();
      if (meal === "yes" && canOpenMeals) {
        toast.success(`Requested ${r.bookingNo}: waiting for approval. A meal is included, so Meal management is opening.`);
        router.push("/meals");
        return;
      }
      toast.success(meal === "yes" ? `Requested ${r.bookingNo}: waiting for approval. A meal is included: ask someone who can open Meals to arrange it.` : `Requested ${r.bookingNo}: waiting for approval.`);
      onBooked(r.id);
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>For a phone call or a walk-in. The dates are held and the booking waits for approval by an Admin; record payments on it once it is approved.</DialogDescription>
        </DialogHeader>
        {loadError ? (
          <p className="text-base">{loadError}</p>
        ) : !halls ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading halls…
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Hall" required className="sm:col-span-2">
              {(p) => (
                <Select
                  value={hallId}
                  onValueChange={(v) => {
                    setHallId(v);
                    setRateKind("STANDARD");
                    const h = halls.find((x) => x.id === v);
                    if (h) {
                      setStartTime(h.openFrom);
                      setEndTime(defaultEnd(h, h.openFrom));
                    }
                  }}
                >
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue placeholder="Choose a hall" />
                  </SelectTrigger>
                  <SelectContent>
                    {halls.map((h) => (
                      <SelectItem key={h.id} value={h.id}>
                        {h.name}
                        {h.capacity ? ` (up to ${h.capacity})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            {hasExhibitionRate && hall ? (
              <fieldset className="flex flex-col gap-2 sm:col-span-2">
                <legend className="mb-1 text-base font-medium">Which rate?</legend>
                {(
                  [
                    ["STANDARD", "Standard rate", hall.dayPricePaise],
                    ["EXHIBITION", "Exhibition rate", hall.exhibitionDayPricePaise],
                  ] as const
                ).map(([value, label, paise]) => (
                  <label key={value} className="flex items-center gap-3 rounded-xl border p-3">
                    <input type="radio" name="rate-kind" checked={rateKind === value} onChange={() => setRateKind(value)} className="size-5" />
                    <span className="font-medium">
                      {label}
                      {paise != null ? <span className="ml-2 font-normal text-muted-foreground">{rupees(paise)} a day</span> : null}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <Field label="Event from date" required>
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={today}
                  value={start}
                  onChange={(e) => {
                    setStart(e.target.value);
                    if (e.target.value > end) setEnd(e.target.value);
                  }}
                />
              )}
            </Field>
            <Field label="Event to date" required>
              {(p) => <Input {...p} type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />}
            </Field>
            {slot && hall ? (
              <>
                <Field label="From time" required helper={`Open ${timeLabel(hall.openFrom)} to ${timeLabel(hall.openTo)}`}>
                  {(p) => (
                    <Input
                      {...p}
                      type="time"
                      step={900}
                      min={hall.openFrom}
                      max={hall.openTo}
                      value={startTime}
                      onChange={(e) => {
                        const v = e.target.value;
                        setStartTime(v);
                        // Keep the slot's length when the start moves, as long as it still ends inside the opening hours.
                        if (v && startTime && endTime && toMin(endTime) > toMin(startTime)) {
                          const next = toMin(v) + (toMin(endTime) - toMin(startTime));
                          if (next <= toMin(hall.openTo)) setEndTime(fromMin(next));
                        }
                      }}
                    />
                  )}
                </Field>
                <Field label="To time" required helper={startTime && endTime && toMin(endTime) > toMin(startTime) ? `That is ${lengthText(toMin(endTime) - toMin(startTime))} each day` : "The slot's end"}>
                  {(p) => <Input {...p} type="time" step={900} min={hall.openFrom} max={hall.openTo} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
                </Field>
              </>
            ) : null}

            {check ? (
              <div className="rounded-xl bg-secondary p-3 text-sm sm:col-span-2" aria-live="polite">
                {check.blockedStart !== start || check.blockedEnd !== end ? <p>The hall is held {formatDate(check.blockedStart)} to {formatDate(check.blockedEnd)}, with a set-up day before and a dismantling day after.</p> : null}
                {check.conflicts.length ? (
                  <p className="font-medium text-destructive">
                    Not free:{" "}
                    {check.conflicts
                      .map((c) => (c.clash ? `${formatDate(c.date)}, ${slotLabel(c.clash.from, c.clash.to)} is already booked` : `${formatDate(c.date)}${c.role === "event" ? "" : ` (${c.role} day)`}, ${DAY_STATUS[c.status as DayStatus]?.label.toLowerCase() ?? c.status}`))
                      .join("; ")}
                    .
                  </p>
                ) : check.problem ? (
                  <p className="font-medium text-destructive">{check.problem}</p>
                ) : (
                  <p className="font-medium text-emerald-800 dark:text-emerald-200">{slot ? "This time is free." : "These dates are free."}</p>
                )}
                {slot && hall ? <BookedSlots hall={hall} booked={check.booked} /> : null}
                {check.quote ? (
                  <p>
                    {check.times ? `Charged at the ${check.times.tierHours} hour price. ` : ""}
                    {rupees(check.quote.subtotalPaise)} + GST {rupees(check.quote.gstPaise)}
                    {check.quote.securityDepositPaise ? ` + security deposit ${rupees(check.quote.securityDepositPaise)}` : ""} = <strong>{rupees(check.quote.totalPaise)}</strong>
                  </p>
                ) : null}
              </div>
            ) : null}

            <Field label="Company or organiser" required>
              {(p) => <Input {...p} value={f.companyName} onChange={set("companyName")} maxLength={200} />}
            </Field>
            <Field label="GSTIN" optional helper="Matches the customer if we have them">
              {(p) => <Input {...p} value={f.gstin} onChange={set("gstin")} maxLength={15} className="uppercase" />}
            </Field>
            <Field label="Contact person" required>
              {(p) => <Input {...p} value={f.contactName} onChange={set("contactName")} maxLength={120} />}
            </Field>
            <Field label="Mobile" required>
              {(p) => <Input {...p} type="tel" inputMode="tel" value={f.phone} onChange={set("phone")} maxLength={20} />}
            </Field>
            <Field label="Email" required helper="Booking emails go here" className="sm:col-span-2">
              {(p) => <Input {...p} type="email" value={f.email} onChange={set("email")} maxLength={200} />}
            </Field>
            <Field label="Event" required helper="e.g. Dealer meet" className="sm:col-span-2">
              {(p) => <Input {...p} value={f.eventName} onChange={set("eventName")} maxLength={200} />}
            </Field>
            <Field label="Layout" optional>
              {(p) => (
                <Select value={f.layout || "none"} onValueChange={(v) => setF((x) => ({ ...x, layout: v === "none" ? "" : v }))}>
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not decided</SelectItem>
                    {(hall?.layouts ?? []).map((l) => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Guests" optional>
              {(p) => <Input {...p} inputMode="numeric" value={f.guests} onChange={set("guests")} maxLength={6} />}
            </Field>
            <fieldset className="flex flex-col gap-2 sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">Meal</legend>
              <div className="flex flex-wrap gap-3">
                {(
                  [
                    ["yes", "Meal included"],
                    ["no", "Meal not included"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 ${meal === k ? "border-primary bg-secondary" : "bg-card"}`}>
                    <Checkbox checked={meal === k} onCheckedChange={() => setMeal(k)} aria-label={label} />
                    <span className="text-base font-medium">{label}</span>
                  </label>
                ))}
              </div>
              <p className="text-sm text-muted-foreground">{meal === "yes" ? (canOpenMeals ? "After you book, you are taken to Meal management to arrange the meal." : "You can't open Meal management. Ask someone who can to arrange the meal.") : "No meal is arranged with this booking."}</p>
            </fieldset>
            <Field label="What they need" optional helper="e.g. Projector, tea twice" className="sm:col-span-2">
              {(p) => <Textarea {...p} rows={2} value={f.needs} onChange={set("needs")} maxLength={1000} />}
            </Field>
            <Field label="Staff notes" optional helper="Only staff see these" className="sm:col-span-2">
              {(p) => <Textarea {...p} rows={2} value={f.notes} onChange={set("notes")} maxLength={1000} />}
            </Field>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !hall || !!check?.conflicts.length || !!check?.problem}>
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} Book
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An hourly hall: the slots already booked on the chosen dates, and what is still free, so staff can pick a time that fits. */
function BookedSlots({ hall, booked }: { hall: BookingFormHall; booked: Check["booked"] }) {
  if (!booked.length) return null;
  const dates = [...new Set(booked.map((b) => b.date))].sort();
  const shown = dates.slice(0, 4);
  return (
    <div className="mt-2 rounded-lg border bg-card p-2.5">
      <p className="font-medium">Already booked in this hall</p>
      <ul className="mt-1 flex flex-col gap-1">
        {shown.map((d) => {
          const mine = booked.filter((b) => b.date === d);
          const free = freeSlots({ from: hall.openFrom, to: hall.openTo }, mine);
          return (
            <li key={d}>
              <span className="font-medium">{formatDate(d)}:</span> {mine.map((b) => `${slotLabel(b.from, b.to)} (${b.companyName})`).join(", ")}
              <span className="block text-muted-foreground">{free.length ? `Free: ${free.map((f) => slotLabel(f.from, f.to)).join(", ")}` : "Nothing free this day"}</span>
            </li>
          );
        })}
      </ul>
      {dates.length > shown.length ? <p className="mt-1 text-muted-foreground">and {dates.length - shown.length} more date{dates.length - shown.length === 1 ? "" : "s"} with bookings</p> : null}
    </div>
  );
}
