"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { Textarea } from "@/components/ui/textarea";
import { addMeterReadingAction, askElectricityChangeAction, askRentChangeAction, correctMeterReadingAction, setupElectricityAction } from "@/lib/actions/admin-rates";
import type { ReadingLine } from "@/lib/admin/electricity";
import { rupees } from "@/lib/admin/format";
import { ADM_LIMIT, isIsoDay } from "@/lib/admin/rules";
import type { AgreementRow } from "@/lib/admin/views";
import { formatDate } from "@/lib/format";
import { addDays } from "@/lib/tickets";

const lastOf = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];
const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  ) : null;

/** A day inside the stretch the change may start in: the day after the current period began, up to its last day. */
function startDay(today: string, from: string, to: string): string {
  const min = addDays(from, 1);
  return today < min ? min : today > to ? to : today;
}

export function RentChangeDialog({ a, today, yearlyRisePct, onOpenChange }: { a: AgreementRow; today: string; yearlyRisePct: string | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const last = lastOf(a.periods)!;
  const [rent, setRent] = useState("");
  const [from, setFrom] = useState(startDay(today, last.fromDate, last.toDate));
  const [narration, setNarration] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rise = yearlyRisePct != null && yearlyRisePct !== "" ? Number(yearlyRisePct) : null;
  const risen = rise != null ? Math.round((last.monthlyRentPaise * (100 + rise)) / 100) : null;
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Ask to change the rent"
      description={`${a.tenantName}, ${a.spaceName}. The rent now is ${rupees(last.monthlyRentPaise)} a month. Nothing changes until the request is approved.`}
      submitLabel="Send for approval"
      pending={pending}
      onSubmit={() => {
        if (!rent.trim()) return setError("Please enter the new monthly rent.");
        if (!isIsoDay(from)) return setError("Please choose the day the new rent starts.");
        if (narration.trim().length < 5) return setError("Please write why the rent changes (at least 5 letters).");
        setError(null);
        run(() => askRentChangeAction({ agreementId: a.id, effectiveFrom: from, newRent: rent, narration: narration.trim() }), "Sent for approval", () => onOpenChange(false));
      }}
    >
      <Field label="New monthly rent, in rupees" required helper={risen != null ? `The yearly rise in Settings is ${rise}%, which makes ${rupees(risen)}.` : "For example 27500 or 1,25,000.50"}>
        {(p) => (
          <div className="flex flex-wrap items-center gap-2">
            <input {...p} value={rent} onChange={(e) => setRent(e.target.value)} inputMode="decimal" className={`${fieldCls} min-w-0 flex-1`} autoComplete="off" />
            {risen != null ? (
              <button type="button" onClick={() => setRent((risen / 100).toFixed(2))} className="h-11 shrink-0 rounded-xl border px-3 text-sm font-medium text-primary">
                Use the yearly rise
              </button>
            ) : null}
          </div>
        )}
      </Field>
      <Field label="The new rent starts on" required helper={`After ${formatDate(last.fromDate)} and up to ${formatDate(last.toDate)}.`}>
        {(p) => <input {...p} type="date" min={addDays(last.fromDate, 1)} max={last.toDate} value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Why does the rent change?" required helper="This is kept with the request, in History and in the rent period.">
        {(p) => <Textarea {...p} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={ADM_LIMIT.reason} rows={3} />}
      </Field>
      <Problem text={error} />
    </FormDialog>
  );
}

/** How electricity is charged: a fixed amount a month, or by the meter at a price for one unit. */
export function ElectricityDialog({ a, kind, today, onOpenChange }: { a: AgreementRow; kind: "setup" | "change"; today: string; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const lastTerm = lastOf(a.terms);
  const [mode, setMode] = useState<"FIXED" | "METER">(lastTerm?.mode ?? "METER");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("");
  const [from, setFrom] = useState(kind === "setup" ? a.startsOn : startDay(today, lastTerm!.fromDate, lastTerm!.toDate));
  const [narration, setNarration] = useState("");
  const [error, setError] = useState<string | null>(null);
  const change = kind === "change";
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={change ? "Ask to change the electricity" : "Set up the electricity"}
      description={
        change
          ? `${a.tenantName}, ${a.spaceName}. Now: ${a.electricityNow}. Nothing changes until the request is approved.`
          : `${a.tenantName}, ${a.spaceName}. This is the first arrangement of the agreement; any later change is asked for and approved.`
      }
      submitLabel={change ? "Send for approval" : "Save"}
      pending={pending}
      onSubmit={() => {
        if (mode === "FIXED" && !amount.trim()) return setError("Please enter the fixed amount a month.");
        if (mode === "METER" && !unit.trim()) return setError("Please enter the price of one unit.");
        if (!isIsoDay(from)) return setError("Please choose the day it starts.");
        if (change && narration.trim().length < 5) return setError("Please write why it changes (at least 5 letters).");
        setError(null);
        const base = { agreementId: a.id, mode, monthlyAmount: amount, unitRate: unit };
        if (change) run(() => askElectricityChangeAction({ ...base, effectiveFrom: from, narration: narration.trim() }), "Sent for approval", () => onOpenChange(false));
        else run(() => setupElectricityAction({ ...base, from }), "Electricity set up", () => onOpenChange(false));
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">How is electricity charged?</legend>
        {(
          [
            ["METER", "By the meter", "The units read on the tenant's meter times a price for one unit."],
            ["FIXED", "A fixed amount a month", "The same amount every month, whatever is used."],
          ] as const
        ).map(([v, title, hint]) => (
          <label key={v} className="flex items-start gap-3 rounded-xl border p-3">
            <input type="radio" name="adm-elec-mode" checked={mode === v} onChange={() => setMode(v)} className="mt-1 size-5" />
            <span>
              <span className="block font-medium">{title}</span>
              <span className="block text-sm text-muted-foreground">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === "FIXED" ? (
        <Field label="Fixed amount a month, in rupees" required helper="For example 2000">
          {(p) => <input {...p} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
        </Field>
      ) : (
        <Field label="Price of one unit, in rupees" required helper="For example 9.5 or 9.375">
          {(p) => <input {...p} value={unit} onChange={(e) => setUnit(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
        </Field>
      )}
      <Field
        label={change ? "The change starts on" : "Electricity starts on"}
        required
        helper={change ? `After ${formatDate(lastTerm!.fromDate)} and up to ${formatDate(lastTerm!.toDate)}.` : `Within the agreement, ${formatDate(a.startsOn)} to ${formatDate(a.endsOn)}.`}
      >
        {(p) => (
          <input {...p} type="date" min={change ? addDays(lastTerm!.fromDate, 1) : a.startsOn} max={change ? lastTerm!.toDate : a.endsOn} value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} />
        )}
      </Field>
      {change ? (
        <Field label="Why does it change?" required helper="This is kept with the request and in History.">
          {(p) => <Textarea {...p} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={ADM_LIMIT.reason} rows={3} />}
        </Field>
      ) : null}
      <Problem text={error} />
    </FormDialog>
  );
}

export function ReadingDialog({ a, today, onOpenChange }: { a: AgreementRow; today: string; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const newest = a.readings[0];
  const lastDay = a.status === "ENDED" && a.endedOn ? a.endedOn : a.endsOn;
  const [day, setDay] = useState(today > lastDay ? lastDay : today);
  const [reading, setReading] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Add a meter reading"
      description={`${a.tenantName}, ${a.spaceName}. ${newest ? `The last reading was ${Number(newest.reading).toLocaleString("en-IN")} on ${formatDate(newest.readOn)}.` : "This is the first reading: it is the starting point, so no units are counted for it."}`}
      submitLabel="Save the reading"
      pending={pending}
      onSubmit={() => {
        if (!isIsoDay(day)) return setError("Please choose the day of the reading.");
        if (!reading.trim()) return setError("Please enter what the meter shows.");
        setError(null);
        run(() => addMeterReadingAction({ agreementId: a.id, readOn: day, reading, note }), "Reading saved", (d) => {
          if (d.warning) toast.warning(d.warning, { duration: 15000 });
          onOpenChange(false);
        });
      }}
    >
      <Field label="Day of the reading" required>
        {(p) => <input {...p} type="date" min={a.startsOn} max={today > lastDay ? lastDay : today} value={day} onChange={(e) => setDay(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="What the meter shows" required helper="For example 12345 or 12345.5">
        {(p) => <input {...p} value={reading} onChange={(e) => setReading(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Note" optional>
        {(p) => <input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={ADM_LIMIT.short} className={fieldCls} autoComplete="off" />}
      </Field>
      <Problem text={error} />
    </FormDialog>
  );
}

export function CorrectReadingDialog({ line, onOpenChange }: { line: ReadingLine; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [reading, setReading] = useState(String(Number(line.reading)));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Correct a meter reading"
      description={`The reading of ${formatDate(line.readOn)} is ${Number(line.reading).toLocaleString("en-IN")}. The old number and your reason stay in History.`}
      submitLabel="Save the correction"
      pending={pending}
      onSubmit={() => {
        if (!reading.trim()) return setError("Please enter the right reading.");
        if (reason.trim().length < 5) return setError("Please write why it is corrected (at least 5 letters).");
        setError(null);
        run(() => correctMeterReadingAction({ id: line.id, reading, reason: reason.trim() }), "Reading corrected", (d) => {
          if (d.warning) toast.warning(d.warning, { duration: 15000 });
          onOpenChange(false);
        });
      }}
    >
      <Field label="The right reading" required>
        {(p) => <input {...p} value={reading} onChange={(e) => setReading(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Why is it corrected?" required>
        {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={3} />}
      </Field>
      <Problem text={error} />
    </FormDialog>
  );
}
