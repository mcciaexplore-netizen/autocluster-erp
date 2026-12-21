"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, FormDialog, stamp, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { removeFigureAction, saveFigureAction } from "@/lib/actions/dashboard-settings";
import type { TargetsPage } from "@/lib/dashboard-data";
import { formatINRShort } from "@/lib/pricing";

type Fig = TargetsPage["figures"][number];
const rupeesText = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));
const WHOLE = "";

/** Settings > Targets and budgets: figures empty until ACDRI gives them; every change asks for a reason and is kept in the history below. */
export function TargetsView({ data }: { data: TargetsPage }) {
  const { pending, run } = useAct();
  const [kind, setKind] = useState(data.kinds[0].key as string);
  const [dept, setDept] = useState(WHOLE);
  const [periodKind, setPeriodKind] = useState<"YEAR" | "MONTH">("YEAR");
  const [period, setPeriod] = useState(data.years[1]?.start ?? data.years[0].start);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<Fig | null>(null);
  const [removeReason, setRemoveReason] = useState("");

  const options = periodKind === "YEAR" ? data.years : data.months;
  const existing = data.figures.find((f) => f.kind === kind && (f.deptCode ?? WHOLE) === dept && f.periodKind === periodKind && f.periodStart === period);

  function change(f: Fig) {
    setKind(f.kind);
    setDept(f.deptCode ?? WHOLE);
    setPeriodKind(f.periodKind);
    setPeriod(f.periodStart);
    setAmount(rupeesText(f.amountPaise));
    setReason("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-col gap-4 rounded-2xl border bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => saveFigureAction({ kind, deptCode: dept || null, periodKind, periodStart: period, amount, reason }),
            existing ? "Figure changed" : "Figure set",
            () => {
              setAmount("");
              setReason("");
            },
          );
        }}
      >
        <h2 className="text-lg font-semibold">Set or change a figure</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="What is it" required>
            {(p) => (
              <select {...p} value={kind} onChange={(e) => setKind(e.target.value)} className={fieldCls}>
                {data.kinds.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="For" required helper="A budget is what is allotted to one department. ACDRI as a whole is its own figure, or the departments added up.">
            {(p) => (
              <select {...p} value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
                <option value={WHOLE}>ACDRI as a whole</option>
                {data.departments.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="For a" required helper={`A financial year starts in ${data.fyMonthName}. A year's figure is spread evenly over its months unless a month has its own.`}>
            {(p) => (
              <select
                {...p}
                value={periodKind}
                onChange={(e) => {
                  const k = e.target.value as "YEAR" | "MONTH";
                  setPeriodKind(k);
                  setPeriod(k === "YEAR" ? (data.years[1]?.start ?? data.years[0].start) : (data.months[6]?.start ?? data.months[0].start));
                }}
                className={fieldCls}
              >
                <option value="YEAR">Financial year</option>
                <option value="MONTH">One month</option>
              </select>
            )}
          </Field>
          <Field label={periodKind === "YEAR" ? "Which year" : "Which month"} required>
            {(p) => (
              <select {...p} value={period} onChange={(e) => setPeriod(e.target.value)} className={fieldCls}>
                {options.map((o) => (
                  <option key={o.start} value={o.start}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Amount in rupees" required helper="For example 1,00,00,000. Up to two decimals.">
            {(p) => <input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={20} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="Why" required helper="At least 5 letters. It is kept in the history.">
            {(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={fieldCls} autoComplete="off" />}
          </Field>
        </div>
        {existing ? <p className="text-sm text-amber-800">This will change the figure that is already set: {formatINRShort(existing.amountPaise)}.</p> : null}
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : existing ? "Change the figure" : "Set the figure"}
          </Button>
        </div>
      </form>

      <section aria-label="Figures set" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Figures set</h2>
        {data.figures.length === 0 ? (
          <p className="rounded-2xl border bg-card p-4 text-base text-muted-foreground">Nothing is set yet. The dashboard shows &ldquo;not set&rdquo; until ACDRI&apos;s targets and budgets are typed in here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.figures.map((f) => (
              <li key={f.id} className="flex flex-col gap-2 rounded-2xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="wrap-anywhere text-base font-medium">
                    {f.kindLabel} <Tag>{f.periodLabel}</Tag>
                  </p>
                  <p className="wrap-anywhere text-sm text-muted-foreground">
                    {f.deptName}: <span className="font-medium text-foreground">{formatINRShort(f.amountPaise)}</span>
                  </p>
                  <p className="wrap-anywhere text-xs text-muted-foreground">
                    {f.setByName} on {stamp(f.updatedAt)}. Reason: {f.narration}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => change(f)}>
                    Change
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setRemoving(f);
                      setRemoveReason("");
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="History" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">History</h2>
        {data.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No change has been made yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.history.map((h) => (
              <li key={h.id} className="rounded-xl border bg-card p-3 text-sm">
                <p className="wrap-anywhere">{h.detail}</p>
                <p className="wrap-anywhere text-xs text-muted-foreground">
                  {h.byName} on {stamp(h.at)}
                  {h.reason ? `. Reason: ${h.reason}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FormDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this figure"
        description={removing ? `${removing.kindLabel}, ${removing.deptName}, ${removing.periodLabel}: ${formatINRShort(removing.amountPaise)}. It is kept in the history.` : undefined}
        submitLabel="Remove the figure"
        pending={pending}
        onSubmit={() => {
          if (!removing) return;
          const id = removing.id;
          run(() => removeFigureAction(id, removeReason), "Figure removed", () => setRemoving(null));
        }}
      >
        <Field label="Why" required helper="At least 5 letters.">
          {(p) => <input {...p} value={removeReason} onChange={(e) => setRemoveReason(e.target.value)} maxLength={500} className={fieldCls} autoComplete="off" />}
        </Field>
      </FormDialog>
    </div>
  );
}
