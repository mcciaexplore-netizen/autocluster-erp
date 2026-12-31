"use client";

import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveAdminRequestListEntryAction } from "@/lib/actions/admin-requests";
import type { RequestListsView } from "@/lib/admin/request-views";
import { REQUEST_LIST_NAME_MAX } from "@/lib/admin/requests";

type Kind = "CATEGORY" | "PLACE";
type Entry = RequestListsView["categories"][number];

function EntryDialog({ kind, entry, onOpenChange }: { kind: Kind; entry: Entry | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const word = kind === "CATEGORY" ? "category" : "place";
  const [name, setName] = useState(entry?.name ?? "");
  const [isActive, setIsActive] = useState(entry?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={entry ? `Change the ${word}` : `Add a ${word}`}
      description={kind === "CATEGORY" ? "What kind of work a request is, for example Electrical." : "Where in the building, for example Ground floor or Seminar hall."}
      submitLabel={entry ? "Save" : `Add the ${word}`}
      pending={pending}
      onSubmit={() => {
        if (!name.trim()) return setError(`Please give the ${word} a name.`);
        setError(null);
        run(() => saveAdminRequestListEntryAction(kind, { id: entry?.id, name, isActive }), `${kind === "CATEGORY" ? "Category" : "Place"} saved`, () => onOpenChange(false));
      }}
    >
      <Field label="Name" required>
        {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={REQUEST_LIST_NAME_MAX} className={fieldCls} autoComplete="off" />}
      </Field>
      {entry ? (
        <label className="flex items-start gap-3 rounded-xl border p-3">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="mt-1 size-5" />
          <span>
            <span className="block font-medium">In use</span>
            <span className="block text-sm text-muted-foreground">Switch off when it is no longer used. Old requests keep it and nothing is ever deleted.</span>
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

function ListBlock({ kind, title, hint, entries, onOpen }: { kind: Kind; title: string; hint: string; entries: Entry[]; onOpen: (d: { kind: Kind; entry: Entry | null }) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
        <Button type="button" size="sm" onClick={() => onOpen({ kind, entry: null })}>
          <Plus aria-hidden /> Add
        </Button>
      </div>
      {entries.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="min-w-0 wrap-anywhere">
                <span className="font-medium">{e.name}</span>
                <span className="ml-2 text-sm text-muted-foreground">
                  {e.uses} request{e.uses === 1 ? "" : "s"}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {e.isActive ? null : <Tag tone="cancelled">Not in use</Tag>}
                <Button size="sm" variant="outline" onClick={() => onOpen({ kind, entry: e })}>
                  <Pencil aria-hidden /> Change
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">None yet.</p>
      )}
    </div>
  );
}

/** Settings > Admin: the categories and places a maintenance request is filed under. */
export function RequestListSettings({ v }: { v: RequestListsView }) {
  const [dialog, setDialog] = useState<{ kind: Kind; entry: Entry | null } | null>(null);
  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
      <div>
        <h2 className="text-lg font-semibold text-primary">Maintenance requests</h2>
        <p className="text-sm text-muted-foreground">The two lists a request to the Admin department is filed under. The categories start with five names; the places start empty and are optional.</p>
      </div>
      <ListBlock kind="CATEGORY" title="Categories" hint="For example Building, Housekeeping, Electrical." entries={v.categories} onOpen={setDialog} />
      <ListBlock kind="PLACE" title="Places" hint="For example Ground floor, Seminar hall. A person can also type where exactly." entries={v.places} onOpen={setDialog} />
      {dialog ? <EntryDialog key={`${dialog.kind}-${dialog.entry?.id ?? "new"}`} kind={dialog.kind} entry={dialog.entry} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </section>
  );
}
