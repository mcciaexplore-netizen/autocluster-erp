"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { Textarea } from "@/components/ui/textarea";
import { assignRequestAction, completeRequestAction, saveRequestActionAction, savePmScheduleAction, startDowntimeAction } from "@/lib/actions/maintenance-request";
import { isIsoDate } from "@/lib/maintenance/calibration";
import { fromIstLocal } from "@/lib/maintenance/ist";
import { LIMIT } from "@/lib/maintenance/limits";
import { PM_UNITS, type PmUnit } from "@/lib/maintenance/states";
import type { PersonOption, PmRow, VendorOption } from "@/lib/maintenance/views";
import { typedNumber } from "@/lib/quotes/strict-number";

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  ) : null;

/** Give a request to a person of Purchase / Store / Maintenance, or take it off them. */
export function AssignDialog({ open, onOpenChange, request, people }: { open: boolean; onOpenChange: (o: boolean) => void; request: { id: string; requestNo: string; assignedToId: string | null }; people: PersonOption[] }) {
  const { pending, run } = useAct();
  const [who, setWho] = useState(request.assignedToId ?? "");
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Give ${request.requestNo} to someone`}
      description="A request that has been given to a person shows as In progress. They hear about it in the bell."
      submitLabel={who ? "Give the request" : "Take it off the person"}
      pending={pending}
      onSubmit={() =>
        run(
          () => assignRequestAction(request.id, who || null),
          who ? "Request given" : "Request taken off",
          () => onOpenChange(false),
        )
      }
    >
      <Field label="Given to">
        {(p) => (
          <select {...p} value={who} onChange={(e) => setWho(e.target.value)} className={fieldCls}>
            <option value="">Nobody yet</option>
            {people.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {!people.length ? <p className="text-sm text-muted-foreground">Nobody is set up in the Purchase / Store / Maintenance department yet (Settings &gt; Organisation).</p> : null}
    </FormDialog>
  );
}

/** Write down the action taken (a note while the work goes on), or close the request with it. */
export function ActionDialog({
  open,
  onOpenChange,
  mode,
  request,
  vendors,
  nowLocal,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: "note" | "done";
  request: { id: string; requestNo: string; actionTaken: string; partsUsed: string; vendorId: string | null; vendorName: string };
  vendors: VendorOption[];
  nowLocal: string;
}) {
  const { pending, run } = useAct();
  const [actionTaken, setActionTaken] = useState(request.actionTaken);
  const [partsUsed, setPartsUsed] = useState(request.partsUsed);
  const [vendorId, setVendorId] = useState(request.vendorId ?? "");
  const [vendorName, setVendorName] = useState(request.vendorId ? "" : request.vendorName);
  const [earlier, setEarlier] = useState(false);
  const [fixed, setFixed] = useState(nowLocal);
  const [error, setError] = useState<string | null>(null);
  const done = mode === "done";

  function save() {
    if (done && actionTaken.trim().length < 5) return setError("Please write the action taken (at least 5 letters) before marking the request done.");
    const fixedAt = done && earlier ? fromIstLocal(fixed) : null;
    if (done && earlier && !fixedAt) return setError("Please choose the date and time it was fixed.");
    setError(null);
    const data = { actionTaken: actionTaken.trim(), partsUsed: partsUsed.trim(), vendorId: vendorId || null, vendorName: vendorId ? "" : vendorName.trim() };
    run(
      () => (done ? completeRequestAction(request.id, { ...data, fixedAt }) : saveRequestActionAction(request.id, data)),
      done ? "Request marked done" : "Saved",
      () => onOpenChange(false),
    );
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={done ? `Mark ${request.requestNo} done` : `Action taken on ${request.requestNo}`}
      description={done ? "Write what was done. The time the machine was down ends now, or when it was fixed." : "Write down what has been done so far. The request stays open."}
      submitLabel={done ? "Mark it done" : "Save"}
      pending={pending}
      onSubmit={save}
      wide
    >
      <Field label="Action taken" required={done} optional={!done}>
        {(p) => <Textarea {...p} value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} maxLength={LIMIT.text} rows={4} />}
      </Field>
      <Field label="Parts used" optional>
        {(p) => <Textarea {...p} value={partsUsed} onChange={(e) => setPartsUsed(e.target.value)} maxLength={LIMIT.text} rows={2} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Vendor" optional helper="Choose from the vendor list, or type the name.">
          {(p) => (
            <select {...p} value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={fieldCls}>
              <option value="">Typed, or none</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!vendorId ? (
          <Field label="Vendor name" optional>
            {(p) => <input {...p} value={vendorName} onChange={(e) => setVendorName(e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
          </Field>
        ) : null}
      </div>
      {done ? (
        <>
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input type="checkbox" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} className="size-5 shrink-0 accent-primary" />
            It was fixed earlier than now
          </label>
          {earlier ? (
            <Field label="Fixed on" required helper="India time.">
              {(p) => <input {...p} type="datetime-local" value={fixed} max={nowLocal} onChange={(e) => setFixed(e.target.value)} className={fieldCls} />}
            </Field>
          ) : null}
        </>
      ) : null}
      <Problem text={error} />
    </FormDialog>
  );
}

/** Mark a machine under maintenance for a range: from now until it is ended, or between two moments. */
export function DowntimeDialog({ open, onOpenChange, machine, nowLocal }: { open: boolean; onOpenChange: (o: boolean) => void; machine: { id: string; equipmentId: string }; nowLocal: string }) {
  const { pending, run } = useAct();
  const [starts, setStarts] = useState(nowLocal);
  const [fixedEnd, setFixedEnd] = useState(false);
  const [ends, setEnds] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Put ${machine.equipmentId} under maintenance`}
      description="The machine shows as Under maintenance for this time, and the time is kept in its log. It does not change the Planning board."
      submitLabel="Save the period"
      pending={pending}
      onSubmit={() => {
        const startsAt = fromIstLocal(starts);
        const endsAt = fixedEnd ? fromIstLocal(ends) : null;
        if (!startsAt) return setError("Please choose when the maintenance starts.");
        if (fixedEnd && !endsAt) return setError("Please choose when it ends.");
        setError(null);
        run(
          () => startDowntimeAction({ equipmentId: machine.id, startsAt, endsAt, reason }),
          "Maintenance period saved",
          () => onOpenChange(false),
        );
      }}
    >
      <Field label="Starts" required helper="India time. A later time plans it ahead.">
        {(p) => <input {...p} type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} className={fieldCls} />}
      </Field>
      <label className="flex min-h-11 items-center gap-3 text-base">
        <input type="checkbox" checked={fixedEnd} onChange={(e) => setFixedEnd(e.target.checked)} className="size-5 shrink-0 accent-primary" />
        I know when it ends
      </label>
      {fixedEnd ? (
        <Field label="Ends" required helper="India time. Leave this off to end it by hand when the machine is back.">
          {(p) => <input {...p} type="datetime-local" value={ends} min={starts} onChange={(e) => setEnds(e.target.value)} className={fieldCls} />}
        </Field>
      ) : null}
      <Field label="Why" required helper="At least 5 letters. It is kept in History.">
        {(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={LIMIT.reason} className={fieldCls} autoComplete="off" />}
      </Field>
      <Problem text={error} />
    </FormDialog>
  );
}

/** A preventive task of a machine: what, how often, when it is next due. */
export function PmDialog({ open, onOpenChange, machine, task, today }: { open: boolean; onOpenChange: (o: boolean) => void; machine: { id: string; equipmentId: string }; task: PmRow | null; today: string }) {
  const { pending, run } = useAct();
  const [title, setTitle] = useState(task?.title ?? "");
  const [everyN, setEveryN] = useState(task ? String(task.everyN) : "3");
  const [unit, setUnit] = useState<PmUnit>((task?.unit as PmUnit) ?? "MONTHS");
  const [nextDueOn, setNextDueOn] = useState(task?.nextDueOn ?? "");
  const [isActive, setIsActive] = useState(task?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={task ? `Change the task of ${machine.equipmentId}` : `A preventive task for ${machine.equipmentId}`}
      description="When the task falls due a request is made for it, and Purchase, Store, Maintenance and the department hear about it a few days before. When the request is done, the next date is worked out from that day."
      submitLabel={task ? "Save the task" : "Add the task"}
      pending={pending}
      onSubmit={() => {
        const n = typedNumber(everyN);
        if (!title.trim()) return setError("Please write the task, for example “Grease the guides”.");
        if (!Number.isInteger(n) || n < 1 || n > 999) return setError("“Every” is a whole number from 1 to 999.");
        if (!isIsoDate(nextDueOn)) return setError("Please choose the date it is next due.");
        setError(null);
        run(
          () => savePmScheduleAction({ id: task?.id, equipmentId: machine.id, title: title.trim(), everyN: n, unit, nextDueOn, isActive }),
          task ? "Task saved" : "Task added",
          () => onOpenChange(false),
        );
      }}
    >
      <Field label="Task" required>
        {(p) => <input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Every" required>
          {(p) => <input {...p} type="number" inputMode="numeric" min={1} max={999} value={everyN} onChange={(e) => setEveryN(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Days or months" required>
          {(p) => (
            <select {...p} value={unit} onChange={(e) => setUnit(e.target.value as PmUnit)} className={fieldCls}>
              {PM_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u === "DAYS" ? "Days" : "Months"}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Field label="Next due on" required helper={!task && !nextDueOn ? `Today is ${today}.` : undefined}>
        {(p) => <input {...p} type="date" value={nextDueOn} onChange={(e) => setNextDueOn(e.target.value)} className={fieldCls} />}
      </Field>
      <label className="flex min-h-11 items-center gap-3 text-base">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="size-5 shrink-0 accent-primary" />
        This task is in use (switch it off to stop requests being made)
      </label>
      <Problem text={error} />
    </FormDialog>
  );
}
