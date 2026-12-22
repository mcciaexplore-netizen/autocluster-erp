"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { raiseRequestAction } from "@/lib/actions/maintenance-request";
import { fromIstLocal } from "@/lib/maintenance/ist";
import { LIMIT } from "@/lib/maintenance/limits";
import { REQUEST_KINDS, REQUEST_KIND_LABEL, URGENCIES, URGENCY_LABEL, type RequestKind, type Urgency } from "@/lib/maintenance/states";
import type { NewRequestView } from "@/lib/maintenance/views";

/** The "Raise a request" page: which machine, what kind, what is wrong, how urgent, and whether the machine cannot be used. */
export function RequestForm({ data }: { data: NewRequestView }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [machineId, setMachineId] = useState(data.preselect ?? "");
  const [kind, setKind] = useState<RequestKind>("BREAKDOWN");
  const [problem, setProblem] = useState("");
  const [urgency, setUrgency] = useState<Urgency>("NORMAL");
  const [down, setDown] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const [noticed, setNoticed] = useState(data.nowLocal);
  const [error, setError] = useState<string | null>(null);

  function save() {
    if (!machineId) return setError("Please choose the machine.");
    if (problem.trim().length < 5) return setError("Please write what is wrong (at least 5 letters).");
    const at = earlier ? fromIstLocal(noticed) : null;
    if (earlier && !at) return setError("Please choose the date and time the problem was noticed.");
    setError(null);
    run(
      () => raiseRequestAction({ equipmentId: machineId, kind, problem: problem.trim(), urgency, noticedAt: at, machineDown: down }),
      "Request raised",
      (r) => router.push(`/maintenance/requests/${r.id}`),
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <Link href="/maintenance/requests" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All requests
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">Raise a request</h1>
        <p className="text-muted-foreground">Purchase, Store and Maintenance, and the head of the machine&apos;s department, hear about it in the bell.</p>
      </div>
      {!data.machines.length ? (
        <p className="rounded-2xl border border-dashed p-6 text-muted-foreground">There is no machine of your departments in the register yet. Add the machines first (Machines &gt; Add a machine).</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Machine" required>
            {(p) => (
              <select {...p} value={machineId} onChange={(e) => setMachineId(e.target.value)} className={fieldCls}>
                <option value="">Choose the machine</option>
                {data.machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.equipmentId}, {m.name} ({m.deptName})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Kind of request" required>
              {(p) => (
                <select {...p} value={kind} onChange={(e) => setKind(e.target.value as RequestKind)} className={fieldCls}>
                  {REQUEST_KINDS.filter((k) => k !== "PREVENTIVE").map((k) => (
                    <option key={k} value={k}>
                      {REQUEST_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="How urgent" required>
              {(p) => (
                <select {...p} value={urgency} onChange={(e) => setUrgency(e.target.value as Urgency)} className={fieldCls}>
                  {URGENCIES.map((u) => (
                    <option key={u} value={u}>
                      {URGENCY_LABEL[u]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <Field label="What is wrong" required helper="Say what happened and what you saw.">
            {(p) => <Textarea {...p} value={problem} onChange={(e) => setProblem(e.target.value)} maxLength={LIMIT.text} rows={4} />}
          </Field>
          <label className="flex min-h-11 items-start gap-3 text-base">
            <input type="checkbox" checked={down} onChange={(e) => setDown(e.target.checked)} className="mt-1 size-5 shrink-0 accent-primary" />
            <span>The machine cannot be used until this is fixed (it is marked Under maintenance, and the time it was down is logged).</span>
          </label>
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input type="checkbox" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} className="size-5 shrink-0 accent-primary" />
            It was noticed earlier than now
          </label>
          {earlier ? (
            <Field label="Noticed on" required helper="India time.">
              {(p) => <input {...p} type="datetime-local" value={noticed} max={data.nowLocal} onChange={(e) => setNoticed(e.target.value)} className={fieldCls} />}
            </Field>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button asChild variant="outline">
              <Link href="/maintenance/requests">Cancel</Link>
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Raise the request"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
