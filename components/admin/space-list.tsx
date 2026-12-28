"use client";

import { Building2, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveSpaceAction } from "@/lib/actions/admin-tenants";
import { ADM_LIMIT } from "@/lib/admin/rules";
import type { SpaceListView, SpaceRow } from "@/lib/admin/views";
import { Section } from "./ui";

function SpaceDialog({ space, onOpenChange }: { space: SpaceRow | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: space?.name ?? "", areaSqFt: space?.areaSqFt ? String(Number(space.areaSqFt)) : "", location: space?.location ?? "", notes: space?.notes ?? "", isActive: space?.isActive ?? true });
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={space ? "Change the space" : "Add a space"}
      description="A shop, a hall, an office room: anything Admin lets out."
      submitLabel={space ? "Save" : "Add the space"}
      pending={pending}
      onSubmit={() => {
        if (!v.name.trim()) return setError("Please give the space a name, for example Shop 1 or Hall A.");
        setError(null);
        run(() => saveSpaceAction({ id: space?.id, ...v }), space ? "Space saved" : "Space added", () => onOpenChange(false));
      }}
    >
      <Field label="Name" required helper="For example Shop 1 or Hall A">
        {(p) => <input {...p} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={ADM_LIMIT.name} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Area, in square feet" optional>
        {(p) => <input {...p} value={v.areaSqFt} onChange={(e) => setV({ ...v, areaSqFt: e.target.value })} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Where it is" optional helper="For example Ground floor, east wing">
        {(p) => <input {...p} value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} maxLength={ADM_LIMIT.short} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Notes" optional>
        {(p) => <Textarea {...p} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      {space ? (
        <label className="flex items-start gap-3 rounded-xl border p-3">
          <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} className="mt-1 size-5" />
          <span>
            <span className="block font-medium">Active</span>
            <span className="block text-sm text-muted-foreground">Switch off when the space is no longer let out. It stays in the list and in History.</span>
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

/** The spaces Admin lets out, who has each today, and what was done to them. */
export function SpaceList({ data }: { data: SpaceListView }) {
  const [dialog, setDialog] = useState<{ space: SpaceRow | null } | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {data.can.manage ? (
        <div className="flex justify-end">
          <Button onClick={() => setDialog({ space: null })}>
            <Plus aria-hidden /> Add a space
          </Button>
        </div>
      ) : null}
      {data.spaces.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {data.spaces.map((s) => (
            <li key={s.id} className="flex flex-col gap-1.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 text-lg font-semibold wrap-anywhere">{s.name}</p>
                <span className="flex items-center gap-2">
                  {!s.isActive ? <Tag tone="cancelled">Inactive</Tag> : s.tenantName ? <Tag tone="ok">Let</Tag> : <Tag tone="plain">Free today</Tag>}
                  {data.can.manage ? (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ space: s })}>
                      <Pencil aria-hidden /> Change
                    </Button>
                  ) : null}
                </span>
              </div>
              <p className="text-sm text-muted-foreground wrap-anywhere">{[s.areaSqFt ? `${Number(s.areaSqFt).toLocaleString("en-IN")} sq ft` : "", s.location].filter(Boolean).join(" · ") || "No area or place noted."}</p>
              {s.tenantName && s.tenantId ? (
                <p className="text-sm">
                  Let to{" "}
                  <Link href={`/admin/tenants/${s.tenantId}`} className="font-medium text-primary wrap-anywhere">
                    {s.tenantName}
                  </Link>
                </p>
              ) : null}
              {s.notes ? <p className="whitespace-pre-wrap text-sm wrap-anywhere">{s.notes}</p> : null}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={Building2} title="No spaces yet" description={data.can.manage ? "Add the shops, halls and rooms that Admin lets out." : "Spaces appear here once Admin adds them."} />
      )}
      {data.history.length ? (
        <Section title="History" hint="What was done to the spaces, who did it and when.">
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
        </Section>
      ) : null}
      {dialog ? <SpaceDialog key={dialog.space?.id ?? "new"} space={dialog.space} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </div>
  );
}
