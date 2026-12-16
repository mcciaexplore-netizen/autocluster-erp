"use client";

import { CalendarOff, Loader2, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addVenueHolidayAction, deleteVenueHolidayAction, setVenueHolidayKindAction } from "@/lib/actions/venues";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { HOLIDAY_KIND, HOLIDAY_KINDS, type HolidayFilter, type HolidayKind } from "@/lib/venues/holidays";
import type { VenueHolidays } from "@/lib/venue-holidays-data";
import { useParamPatch } from "./booking-bits";

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const weekday = (d: string) => WEEKDAY.format(new Date(`${d}T00:00:00Z`));
const month = (d: string) => MONTH.format(new Date(`${d}T00:00:00Z`));

const FILTERS: { value: HolidayFilter; label: string }[] = [
  { value: "all", label: "All holidays" },
  { value: "AUTO_CLUSTER", label: HOLIDAY_KIND.AUTO_CLUSTER.plural },
  { value: "NATIONAL", label: HOLIDAY_KIND.NATIONAL.plural },
];

/** Venues > Holidays: the holiday list with a filter by type, and (for people who manage the halls) adding, changing and removing. */
export function VenueHolidaysView({ data }: { data: VenueHolidays }) {
  const router = useRouter();
  const { set } = useParamPatch();
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();

  const groups: { month: string; rows: typeof data.holidays }[] = [];
  for (const h of data.holidays) {
    const m = month(h.date);
    const last = groups[groups.length - 1];
    if (last?.month === m) last.rows.push(h);
    else groups.push({ month: m, rows: [h] });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by type">
        <span className="text-sm font-medium text-muted-foreground">Filter by</span>
        {FILTERS.map((f) => {
          const on = data.filter === f.value;
          return (
            <button key={f.value} type="button" aria-pressed={on} onClick={() => set({ kind: f.value === "all" ? null : f.value })} className={cn("h-9 rounded-full border px-3.5 text-sm font-medium transition", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-secondary")}>
              {f.label} <span className={cn("ml-1 tabular-nums", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{data.counts[f.value === "all" ? "all" : f.value]}</span>
            </button>
          );
        })}
        </div>
        {data.pastCount > 0 || data.showPast ? (
          <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => set({ past: data.showPast ? null : "1" })}>
            {data.showPast ? "Hide past holidays" : `Show past holidays (${data.pastCount})`}
          </button>
        ) : null}
        {data.canEdit ? (
          <Button className="ml-auto" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add holiday
          </Button>
        ) : null}
      </div>

      {groups.length ? (
        groups.map((g) => (
          <section key={g.month} aria-label={g.month} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-muted-foreground">{g.month}</h2>
            <ul className="divide-y rounded-2xl border bg-card">
              {g.rows.map((h) => (
                <li key={h.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5", h.date < data.today && "text-muted-foreground")}>
                  <span className="w-32 shrink-0 tabular-nums">
                    {formatDate(h.date)} <span className="text-sm text-muted-foreground">{weekday(h.date)}</span>
                  </span>
                  <span className="min-w-0 flex-1 font-medium">{h.name}</span>
                  {data.canEdit ? (
                    <Select
                      value={h.kind}
                      onValueChange={(v) =>
                        start(async () => {
                          const r = await setVenueHolidayKindAction(h.id, v as HolidayKind);
                          if (!r.ok) return void toast.error(r.message);
                          toast.success(`${h.name} is now an ${HOLIDAY_KIND[v as HolidayKind].label.toLowerCase()}`);
                          router.refresh();
                        })
                      }
                    >
                      <SelectTrigger className={cn("h-8 w-52 text-sm", HOLIDAY_KIND[h.kind].cls)} aria-label={`Type of ${h.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {HOLIDAY_KINDS.map((k) => (
                          <SelectItem key={k} value={k}>
                            {HOLIDAY_KIND[k].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm", HOLIDAY_KIND[h.kind].cls)}>{HOLIDAY_KIND[h.kind].label}</span>
                  )}
                  {data.canEdit ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${h.name}`}
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await deleteVenueHolidayAction(h.id);
                          if (!r.ok) return void toast.error(r.message);
                          toast.success(`${h.name} removed`);
                          router.refresh();
                        })
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-2xl border bg-card p-8 text-center text-muted-foreground">
          <CalendarOff className="size-8" aria-hidden />
          <p className="text-base">{data.filter === "all" ? "No holidays coming up." : `No ${HOLIDAY_KIND[data.filter].plural.toLowerCase()} coming up.`}</p>
          {data.canEdit ? <p className="text-sm">Use Add holiday to add one.</p> : null}
        </div>
      )}

      {adding ? <AddHolidayDialog defaultKind={data.filter === "NATIONAL" ? "NATIONAL" : "AUTO_CLUSTER"} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** The form that opens from "Add holiday": the date, the holiday's name and its type. Starts empty each time it opens. */
function AddHolidayDialog({ defaultKind, onClose }: { defaultKind: HolidayKind; onClose: () => void }) {
  const router = useRouter();
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<HolidayKind>(defaultKind);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const [pending, start] = useTransition();

  const add = () => {
    setError(null);
    if (!date) return setError({ field: "date", message: "Please choose the date." });
    if (!name.trim()) return setError({ field: "name", message: "Please enter the holiday name, e.g. Diwali." });
    start(async () => {
      const r = await addVenueHolidayAction({ date, name, kind });
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${name.trim()} added`);
      onClose();
      router.refresh();
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a holiday</DialogTitle>
          <DialogDescription>It is marked on the Venues calendar, and machines that need an operator don&apos;t work on it.</DialogDescription>
        </DialogHeader>
        <form
          id="add-holiday"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field label="Date" required error={error?.field === "date" ? error.message : undefined}>
            {(p) => <Input {...p} type="date" value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} autoFocus />}
          </Field>
          <Field label="Holiday" required error={error?.field === "name" ? error.message : undefined}>
            {(p) => <Input {...p} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="e.g. Diwali (Lakshmi Puja)" maxLength={80} />}
          </Field>
          <Field label="Type" required>
            {(p) => (
              <Select value={kind} onValueChange={(v) => setKind(v as HolidayKind)}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HOLIDAY_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {HOLIDAY_KIND[k].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="add-holiday" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add holiday
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
