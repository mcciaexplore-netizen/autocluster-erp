"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveMaintenanceSettingsAction } from "@/lib/actions/maintenance-settings";
import { ID_PATTERN_MAX } from "@/lib/maintenance/equipment-id";
import { POLICIES, POLICY_LABEL } from "@/lib/maintenance/states";
import type { MaintenanceSettingsView } from "@/lib/maintenance/views";
import { typedNumber } from "@/lib/quotes/strict-number";
import { Notice, Section } from "./ui";

const num = (v: string) => typedNumber(v);

/** Settings > Maintenance. Nothing here is decided by the program: every value is ACDRI's. */
export function MaintenanceSettings({ data }: { data: MaintenanceSettingsView }) {
  const { pending, run } = useAct();
  const [pattern, setPattern] = useState(data.equipmentIdPattern);
  const [prefix, setPrefix] = useState(data.requestPrefix);
  const [interval, setInterval_] = useState(String(data.defaultIntervalMonths));
  const [calLead, setCalLead] = useState(String(data.calibrationLeadDays));
  const [amcLead, setAmcLead] = useState(String(data.amcLeadDays));
  const [pmLead, setPmLead] = useState(String(data.pmLeadDays));
  const [policy, setPolicy] = useState(data.hardBlockPolicy);
  const [error, setError] = useState<string | null>(null);

  function save() {
    const values = { defaultIntervalMonths: num(interval), calibrationLeadDays: num(calLead), amcLeadDays: num(amcLead), pmLeadDays: num(pmLead) };
    if (Object.values(values).some((n) => !Number.isInteger(n))) return setError("Please write whole numbers in the number boxes.");
    setError(null);
    run(() => saveMaintenanceSettingsAction({ equipmentIdPattern: pattern, requestPrefix: prefix, hardBlockPolicy: policy, ...values }), "Settings saved");
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      <Section title="Equipment IDs" hint="Reports print the equipment ID, so it is the one ACDRI uses on the machine.">
        <div className="flex flex-col gap-4">
          <Field
            label="Equipment ID pattern"
            optional
            helper={
              <>
                Write the ID with the running number as {"{seq2}"}, {"{seq3}"} or {"{seq4}"} (the number of digits at least), for example <code>XX/MC/{"{seq2}"}</code>. Empty means an ID is typed freely.{" "}
                {data.nextId ? `The next machine would get ${data.nextId}.` : ""}
              </>
            }
          >
            {(p) => <input {...p} value={pattern} onChange={(e) => setPattern(e.target.value)} maxLength={ID_PATTERN_MAX} className={fieldCls} autoComplete="off" />}
          </Field>
          {data.machines ? <Notice>The {data.machines} {data.machines === 1 ? "machine" : "machines"} already in the register keep {data.machines === 1 ? "its" : "their"} IDs, even if {data.machines === 1 ? "it does" : "they do"} not match a new pattern.</Notice> : null}
        </div>
      </Section>

      <Section title="Calibration" hint="Used when a machine has no interval of its own.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Calibrate every (months)" required>
            {(p) => <input {...p} inputMode="numeric" value={interval} onChange={(e) => setInterval_(e.target.value)} className={fieldCls} />}
          </Field>
          <Field label="Remind and show as “due soon” this many days before" required helper="The reminder goes out from 9 a.m. India time, once a day.">
            {(p) => <input {...p} inputMode="numeric" value={calLead} onChange={(e) => setCalLead(e.target.value)} className={fieldCls} />}
          </Field>
        </div>
      </Section>

      <Section title="Reminders and numbers">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="AMC ending: remind this many days before" required>
            {(p) => <input {...p} inputMode="numeric" value={amcLead} onChange={(e) => setAmcLead(e.target.value)} className={fieldCls} />}
          </Field>
          <Field label="Preventive maintenance: remind this many days before" required>
            {(p) => <input {...p} inputMode="numeric" value={pmLead} onChange={(e) => setPmLead(e.target.value)} className={fieldCls} />}
          </Field>
          <Field label="Request number prefix" required helper="Requests are numbered like MR-0001: 1 to 10 letters or digits.">
            {(p) => <input {...p} value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={10} className={fieldCls} autoComplete="off" />}
          </Field>
        </div>
      </Section>

      <Section title="A machine that is out of calibration" hint="What Lab work does when a data sheet or test report uses a machine with no valid calibration on the test date. Warn and Block take the place of the switch in Settings > Lab work. It only applies while Maintenance is switched on.">
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">What happens when a machine is out of calibration</legend>
          {POLICIES.map((o) => (
            <label key={o} className="flex min-h-11 items-start gap-3 rounded-xl border p-3 text-base has-[:checked]:border-primary has-[:checked]:bg-primary/5">
              <input type="radio" name="policy" value={o} checked={policy === o} onChange={() => setPolicy(o)} className="mt-1 size-5 accent-primary" />
              <span className="min-w-0 wrap-anywhere">{POLICY_LABEL[o]}</span>
            </label>
          ))}
        </fieldset>
        <p className="mt-2 text-sm text-muted-foreground">Warn is the starting setting: a machine out of calibration shows a warning and the person who authorises writes a reason. Choose Block to refuse such a machine; Off leaves it to Lab work&apos;s own switch in Settings &gt; Lab work.</p>
      </Section>

      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save the settings"}
        </Button>
      </div>

      <Section title="What was changed here" hint="The last changes to these settings, and who made them.">
        {data.history.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.history.map((h) => (
              <li key={h.id} className="p-3 text-sm">
                <p className="wrap-anywhere">{h.detail}</p>
                <p className="text-xs text-muted-foreground">
                  {stamp(h.at)} · {h.by}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has been changed yet.</p>
        )}
      </Section>
    </form>
  );
}
