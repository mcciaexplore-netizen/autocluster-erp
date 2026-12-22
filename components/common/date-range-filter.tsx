"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { customRange, PERIOD_KINDS, RANGE_LABELS, rangeFor, shiftRange, type DateRange, type PeriodKind } from "@/lib/date-ranges";
import { addDaysIso } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";

const ALL = "all";

/**
 * Pick the dates to look at: a day, week, month, quarter, half-year or financial year (with arrows to the one before and after),
 * or any two dates. Shared by every list that filters by date. `value` null means all dates.
 */
export function DateRangeFilter({ value, onChange, label = "Dates", className, quickDays, fyStartMonth = 4, noAll }: { /** No "All dates" choice and no Clear button: a page that always needs a range (the dashboard). */ noAll?: boolean; value: DateRange | null; /** The month the financial year starts (Settings); April when not given. */ fyStartMonth?: number; onChange: (r: DateRange | null) => void; label?: string; className?: string; /** Also show Yesterday, Today and Tomorrow buttons (a day view, like Planning). */ quickDays?: boolean }) {
  const id = useId();
  const today = todayInIndia();
  const kind = value?.kind ?? ALL;
  const choose = (v: string) => {
    if (v === ALL) return onChange(null);
    if (v === "custom") return onChange(customRange(value?.from ?? today, value?.to ?? today));
    onChange(rangeFor(v as PeriodKind, value?.from ?? today, fyStartMonth));
  };
  return (
    <div className={className} role="group" aria-label={label}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={kind} onValueChange={choose}>
          <SelectTrigger id={id} className="h-11 w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {noAll ? null : <SelectItem value={ALL}>All dates</SelectItem>}
            {PERIOD_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {RANGE_LABELS[k]}
              </SelectItem>
            ))}
            <SelectItem value="custom">{RANGE_LABELS.custom} range</SelectItem>
          </SelectContent>
        </Select>
        {quickDays ? (
          <div className="inline-flex flex-wrap items-center gap-1" role="group" aria-label="Quick days">
            {([["Yesterday", -1], ["Today", 0], ["Tomorrow", 1]] as const).map(([name, n]) => {
              const on = value?.kind === "day" && value.from === addDaysIso(today, n);
              return (
                <Button key={name} type="button" variant={on ? "default" : "outline"} className="h-11" aria-pressed={on} onClick={() => onChange(rangeFor("day", addDaysIso(today, n)))}>
                  {name}
                </Button>
              );
            })}
          </div>
        ) : null}
        {value && value.kind !== "custom" ? (
          <div className="inline-flex flex-wrap items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="size-11" aria-label={`Previous ${RANGE_LABELS[value.kind].toLowerCase()}`} onClick={() => onChange(shiftRange(value, -1, fyStartMonth))}>
              <ChevronLeft aria-hidden />
            </Button>
            <span className="min-w-32 px-1 text-center text-sm font-medium sm:min-w-40" aria-live="polite">
              {value.label}
            </span>
            <Button type="button" variant="outline" size="icon" className="size-11" aria-label={`Next ${RANGE_LABELS[value.kind].toLowerCase()}`} onClick={() => onChange(shiftRange(value, 1, fyStartMonth))}>
              <ChevronRight aria-hidden />
            </Button>
            <Button type="button" variant="ghost" className="h-11" onClick={() => onChange(rangeFor(value.kind as PeriodKind, today, fyStartMonth))}>
              This {RANGE_LABELS[value.kind].toLowerCase()}
            </Button>
          </div>
        ) : null}
        {value?.kind === "custom" ? (
          <div className="inline-flex flex-wrap items-center gap-2">
            <Input type="date" aria-label="From date" className="h-11 w-40" value={value.from} max={value.to} onChange={(e) => onChange(customRange(e.target.value, value.to))} />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" aria-label="To date" className="h-11 w-40" value={value.to} min={value.from} onChange={(e) => onChange(customRange(value.from, e.target.value))} />
          </div>
        ) : null}
        {value && !noAll ? (
          <Button type="button" variant="ghost" className="h-11" onClick={() => onChange(null)}>
            <X aria-hidden /> Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}
