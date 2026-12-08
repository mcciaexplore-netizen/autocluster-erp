"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { checkRangeAction, createStaffBookingAction, loadBookingFormHalls } from "@/lib/actions/venue-bookings";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { BookingFormHall } from "@/lib/venue-bookings-data";
import { addDaysTo, DAY_STATUS, isDate, type DayStatus } from "@/lib/venues/rules";
import { rupees } from "./booking-bits";

type Check = Awaited<ReturnType<typeof checkRangeAction>> extends infer R ? (R extends { ok: true; check: infer C } ? C : never) : never;

/** A phone or walk-in booking. The dates are held (pencil) until the date picked; payments are recorded on the booking. */
export function StaffBookingDialog({ hallSlug, date, onClose, onBooked }: { hallSlug: string | null; date: string | null; onClose: () => void; onBooked: (id: string) => void }) {
  const router = useRouter();
  const today = todayInIndia();
  const [halls, setHalls] = useState<BookingFormHall[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hallId, setHallId] = useState("");
  const [start, setStart] = useState(isDate(date) && date >= today ? date : today);
  const [end, setEnd] = useState(isDate(date) && date >= today ? date : today);
  const [tier, setTier] = useState<number | null>(null);
  const [startTime, setStartTime] = useState("");
  const [holdUntil, setHoldUntil] = useState(addDaysTo(today, 2));
  const [f, setF] = useState({ companyName: "", gstin: "", contactName: "", phone: "", email: "", eventName: "", layout: "", guests: "", needs: "", notes: "" });
  const [check, setCheck] = useState<Check | null>(null);
  const [saving, startSave] = useTransition();
  const hall = halls?.find((h) => h.id === hallId) ?? null;

  useEffect(() => {
    loadBookingFormHalls().then((r) => {
      if (!r.ok) return setLoadError(r.message);
      setHalls(r.halls);
      const h = r.halls.find((x) => x.slug === hallSlug) ?? r.halls[0];
      if (h) {
        setHallId(h.id);
        setTier(h.hourlyTiers[0]?.hours ?? null);
        setStartTime(h.openFrom);
      }
    });
  }, [hallSlug]);

  useEffect(() => {
    if (!hall || !isDate(start) || !isDate(end)) return;
    let live = true;
    const t = setTimeout(() => {
      checkRangeAction(hall.id, start, end, hall.pricingMode === "hourly" ? tier : null).then((r) => {
        if (live && r.ok) setCheck(r.check);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [hall, start, end, tier]);

  const lastHold = check ? addDaysTo(check.blockedStart, -1) : null;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = () => {
    if (!hall) return;
    startSave(async () => {
      const r = await createStaffBookingAction({
        hallId: hall.id,
        eventStart: start,
        eventEnd: end,
        tierHours: hall.pricingMode === "hourly" ? tier : null,
        startTime: hall.pricingMode === "hourly" ? startTime : null,
        holdUntil,
        customerId: null,
        companyName: f.companyName,
        gstin: f.gstin.trim().toUpperCase(),
        contactName: f.contactName,
        email: f.email,
        phone: f.phone,
        eventName: f.eventName,
        layout: f.layout,
        guests: f.guests.trim() ? Number(f.guests) || null : null,
        needs: f.needs,
        notes: f.notes,
      });
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Booked ${r.bookingNo}. The dates are held until ${formatDate(holdUntil)}.`);
      router.refresh();
      onBooked(r.id);
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>For a phone call or a walk-in. The dates are held as a pencil until the date you pick; record payments on the booking.</DialogDescription>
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
                    const h = halls.find((x) => x.id === v);
                    setTier(h?.hourlyTiers[0]?.hours ?? null);
                    if (h) setStartTime(h.openFrom);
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
            <Field label="Event starts" required>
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
            <Field label="Event ends" required>
              {(p) => <Input {...p} type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />}
            </Field>
            {hall?.pricingMode === "hourly" ? (
              <>
                <Field label="Duration" required>
                  {(p) => (
                    <Select value={tier ? String(tier) : ""} onValueChange={(v) => setTier(Number(v))}>
                      <SelectTrigger {...p} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {hall.hourlyTiers.map((t) => (
                          <SelectItem key={t.hours} value={String(t.hours)}>
                            {t.hours} hours ({rupees(t.pricePaise)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label="Starts at" required helper={`Open ${hall.openFrom} to ${hall.openTo}`}>
                  {(p) => <Input {...p} type="time" step={1800} value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
                </Field>
              </>
            ) : null}

            {check ? (
              <div className="rounded-xl bg-secondary p-3 text-sm sm:col-span-2" aria-live="polite">
                {check.blockedStart !== start || check.blockedEnd !== end ? <p>The hall is held {formatDate(check.blockedStart)} to {formatDate(check.blockedEnd)}, with a set-up day before and a dismantling day after.</p> : null}
                {check.conflicts.length ? (
                  <p className="font-medium text-destructive">
                    Not free: {check.conflicts.map((c) => `${formatDate(c.date)}${c.role === "event" ? "" : ` (${c.role} day)`}, ${DAY_STATUS[c.status as DayStatus]?.label.toLowerCase() ?? c.status}`).join("; ")}.
                  </p>
                ) : check.problem ? (
                  <p className="font-medium text-destructive">{check.problem}</p>
                ) : (
                  <p className="font-medium text-emerald-800 dark:text-emerald-200">These dates are free.</p>
                )}
                {check.quote ? (
                  <p>
                    {rupees(check.quote.subtotalPaise)} + GST {rupees(check.quote.gstPaise)}
                    {check.quote.securityDepositPaise ? ` + security deposit ${rupees(check.quote.securityDepositPaise)}` : ""} = <strong>{rupees(check.quote.totalPaise)}</strong>
                  </p>
                ) : null}
              </div>
            ) : null}

            <Field label="Hold the dates until" required helper="The hold ends at midnight of this date. Before the first booked day." className="sm:col-span-2">
              {(p) => <Input {...p} type="date" min={today} max={lastHold ?? undefined} value={holdUntil} onChange={(e) => setHoldUntil(e.target.value)} />}
            </Field>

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
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} Book and hold
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
