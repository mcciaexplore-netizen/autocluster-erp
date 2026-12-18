"use client";

import { ChevronDown, ChevronUp, Loader2, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ActiveChip, Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { addOptionAction, reorderOptionsAction, setOptionActiveAction, updateOptionAction } from "@/lib/payadv/actions/config";
import { TDS_LIST_KEY, moveId } from "@/lib/payadv/admin/option-lists";

export interface ListOption {
  id: string;
  label: string;
  value: string;
  isActive: boolean;
}
export interface OptionList {
  listKey: string;
  title: string;
  options: ListOption[];
}

function ListCard({ list }: { list: OptionList }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [added, setAdded] = useState("");
  const isTds = list.listKey === TDS_LIST_KEY;
  const ids = list.options.map((o) => o.id);

  const act = (fn: () => Promise<{ ok: boolean; message?: string }>, ok?: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      if (ok) toast.success(ok);
      after?.();
      router.refresh();
    });

  return (
    <Panel title={list.title} description={isTds ? "The TDS percentages Finance can choose. Percentages from 0 to 100." : "The choices people pick from. Switch one off to stop offering it; nothing already submitted changes."}>
      <ul className="divide-y rounded-xl border">
        {list.options.map((o, i) => (
          <li key={o.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="flex flex-col">
              <Button type="button" variant="ghost" size="icon-xs" disabled={pending || i === 0} aria-label={`Move ${o.label} up`} onClick={() => act(() => reorderOptionsAction(list.listKey, moveId(ids, o.id, "up")))}>
                <ChevronUp aria-hidden />
              </Button>
              <Button type="button" variant="ghost" size="icon-xs" disabled={pending || i === list.options.length - 1} aria-label={`Move ${o.label} down`} onClick={() => act(() => reorderOptionsAction(list.listKey, moveId(ids, o.id, "down")))}>
                <ChevronDown aria-hidden />
              </Button>
            </span>
            {editing?.id === o.id ? (
              <form
                className="flex min-w-0 flex-1 items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  act(() => updateOptionAction(o.id, editing.text), "Saved.", () => setEditing(null));
                }}
              >
                <Input aria-label="Choice" autoFocus value={editing.text} onChange={(e) => setEditing({ id: o.id, text: e.target.value })} className="max-w-xs" inputMode={isTds ? "decimal" : undefined} />
                <Button type="submit" size="sm" disabled={pending}>
                  Save
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <span className={o.isActive ? "min-w-0 flex-1 font-medium" : "min-w-0 flex-1 text-muted-foreground"}>
                  {o.label}
                  {isTds ? " %" : ""}
                </span>
                {!o.isActive ? <ActiveChip active={false} /> : null}
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${o.label}`} disabled={pending} onClick={() => setEditing({ id: o.id, text: o.label })}>
                  <Pencil aria-hidden />
                </Button>
                <Switch checked={o.isActive} disabled={pending} aria-label={`${o.label} is on`} onCheckedChange={(on) => act(() => setOptionActiveAction(o.id, on))} />
              </>
            )}
          </li>
        ))}
        {!list.options.length ? <li className="px-3 py-4 text-sm text-muted-foreground">Nothing in this list yet.</li> : null}
      </ul>
      <form
        className="mt-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => addOptionAction(list.listKey, added), "Added.", () => setAdded(""));
        }}
      >
        <Input aria-label={`Add to ${list.title}`} value={added} onChange={(e) => setAdded(e.target.value)} placeholder={isTds ? "e.g. 7.5" : "New choice"} className="max-w-xs" inputMode={isTds ? "decimal" : undefined} />
        <Button type="submit" disabled={pending || !added.trim()}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add
        </Button>
      </form>
    </Panel>
  );
}

/** Every editable dropdown list: add, rename, reorder (arrows) and switch off. */
export function OptionLists({ lists }: { lists: OptionList[] }) {
  return (
    <div className="flex flex-col gap-6">
      {lists.map((l) => (
        <ListCard key={l.listKey} list={l} />
      ))}
    </div>
  );
}
