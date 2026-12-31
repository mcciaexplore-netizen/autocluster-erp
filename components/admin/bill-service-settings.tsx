"use client";

import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveBillServiceAction } from "@/lib/actions/admin-vendor-bills";
import type { BillServicesView } from "@/lib/admin/vendor-bill-views";

type Service = BillServicesView["services"][number];

function ServiceDialog({ service, onOpenChange }: { service: Service | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [name, setName] = useState(service?.name ?? "");
  const [isActive, setIsActive] = useState(service?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={service ? "Change the service" : "Add a service"}
      description="A service is what a vendor bills for, such as Housekeeping or Security."
      submitLabel={service ? "Save" : "Add the service"}
      pending={pending}
      onSubmit={() => {
        if (!name.trim()) return setError("Please give the service a name, for example Housekeeping or Security.");
        setError(null);
        run(() => saveBillServiceAction({ id: service?.id, name, isActive }), service ? "Service saved" : "Service added", () => onOpenChange(false));
      }}
    >
      <Field label="Name" required>
        {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={fieldCls} autoComplete="off" />}
      </Field>
      {service ? (
        <label className="flex items-start gap-3 rounded-xl border p-3">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="mt-1 size-5" />
          <span>
            <span className="block font-medium">In use</span>
            <span className="block text-sm text-muted-foreground">Switch off when the service is no longer used. Old bills keep it and a service is never deleted.</span>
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

/** Settings > Admin: the services of the housekeeping and security bills register. Empty until Admin fills it in. */
export function BillServiceSettings({ v }: { v: BillServicesView }) {
  const [dialog, setDialog] = useState<{ service: Service | null } | null>(null);
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-primary">Housekeeping and security services</h2>
          <p className="text-sm text-muted-foreground">The services a vendor bill is entered under, for example Housekeeping and Security. The list starts empty; a bill cannot be entered until it has at least one service.</p>
        </div>
        <Button type="button" onClick={() => setDialog({ service: null })}>
          <Plus aria-hidden /> Add a service
        </Button>
      </div>
      {v.services.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {v.services.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="min-w-0 wrap-anywhere">
                <span className="font-medium">{s.name}</span>
                <span className="ml-2 text-sm text-muted-foreground">
                  {s.uses} bill{s.uses === 1 ? "" : "s"}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {s.isActive ? null : <Tag tone="cancelled">Not in use</Tag>}
                <Button size="sm" variant="outline" onClick={() => setDialog({ service: s })}>
                  <Pencil aria-hidden /> Change
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No service yet.</p>
      )}
      {dialog ? <ServiceDialog key={dialog.service?.id ?? "new"} service={dialog.service} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </section>
  );
}
