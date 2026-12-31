"use client";

import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveExpenseHeadAction } from "@/lib/actions/admin-expenses";
import type { ExpenseHeadsView } from "@/lib/admin/expense-views";

type Head = ExpenseHeadsView["heads"][number];

function HeadDialog({ head, onOpenChange }: { head: Head | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [name, setName] = useState(head?.name ?? "");
  const [isActive, setIsActive] = useState(head?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={head ? "Change the head" : "Add a head"}
      description="A head is what an expense is for, such as Cleaning material or Repairs."
      submitLabel={head ? "Save" : "Add the head"}
      pending={pending}
      onSubmit={() => {
        if (!name.trim()) return setError("Please give the head a name, for example Cleaning material or Repairs.");
        setError(null);
        run(() => saveExpenseHeadAction({ id: head?.id, name, isActive }), head ? "Head saved" : "Head added", () => onOpenChange(false));
      }}
    >
      <Field label="Name" required>
        {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={fieldCls} autoComplete="off" />}
      </Field>
      {head ? (
        <label className="flex items-start gap-3 rounded-xl border p-3">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="mt-1 size-5" />
          <span>
            <span className="block font-medium">In use</span>
            <span className="block text-sm text-muted-foreground">Switch off when the head is no longer used. Old expenses keep it and a head is never deleted.</span>
          </span>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Settings > Admin: the heads that space-wise expenses are booked under. Empty until Admin fills it in. */
export function ExpenseHeadSettings({ v }: { v: ExpenseHeadsView }) {
  const [dialog, setDialog] = useState<{ head: Head | null } | null>(null);
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-primary">Expense heads</h2>
          <p className="text-sm text-muted-foreground">What an expense of the building is booked under. The list starts empty; the Admin department cannot add an expense until it has at least one head.</p>
        </div>
        <Button type="button" onClick={() => setDialog({ head: null })}>
          <Plus aria-hidden /> Add a head
        </Button>
      </div>
      {v.heads.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {v.heads.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="min-w-0 wrap-anywhere">
                <span className="font-medium">{h.name}</span>
                <span className="ml-2 text-sm text-muted-foreground">{h.uses} expense{h.uses === 1 ? "" : "s"}</span>
              </span>
              <span className="flex items-center gap-2">
                {h.isActive ? null : <Tag tone="cancelled">Not in use</Tag>}
                <Button size="sm" variant="outline" onClick={() => setDialog({ head: h })}>
                  <Pencil aria-hidden /> Change
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No head yet.</p>
      )}
      {dialog ? <HeadDialog key={dialog.head?.id ?? "new"} head={dialog.head} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </section>
  );
}
