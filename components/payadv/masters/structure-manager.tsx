"use client";

import { ArrowDown, ArrowUp, Info, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ActiveToggle, StatusPill } from "@/components/payadv/masters/active-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { moveStructureAction, saveStructureAction, setStructureActiveAction } from "@/lib/payadv/actions/structure";
import type { StructureItem } from "@/lib/payadv/data/structure";
import { STRUCTURE_WORDS, type StructureKind } from "@/lib/payadv/masters/validation";
import { cn } from "@/lib/utils";

type Person = { id: string; name: string; isActive: boolean };
const NONE = "__none";

/** Add one (item = null) or change one: name, code (departments and branches) and the head (departments). */
function ItemForm({ kind, item, people, onDone }: { kind: StructureKind; item: StructureItem | null; people: Person[]; onDone: () => void }) {
  const router = useRouter();
  const w = STRUCTURE_WORDS[kind];
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [head, setHead] = useState(item?.headEmployeeId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Only people who are active can be chosen as the head; the current head stays in the list so the choice shows.
  const choices = people.filter((p) => p.isActive || p.id === item?.headEmployeeId);

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await saveStructureAction(kind, item?.id ?? null, { name, code, headEmployeeId: head || null });
      if (!r.ok) return void setError(r.message);
      toast.success(item ? "Saved." : `${name.trim()} was added.`);
      if (!item) {
        setName("");
        setCode("");
        setHead("");
      }
      router.refresh();
      onDone();
    });

  const id = item?.id ?? "new";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`name-${id}`} className="text-xs font-medium text-muted-foreground">
          Name
        </label>
        <Input id={`name-${id}`} required value={name} onChange={(e) => setName(e.target.value)} className="w-60" autoComplete="off" readOnly={!!item?.shared} />
      </div>
      {kind === "department" && !item?.shared ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`code-${id}`} className="text-xs font-medium text-muted-foreground">
            Code (optional)
          </label>
          <Input id={`code-${id}`} value={code} onChange={(e) => setCode(e.target.value)} className="w-32 uppercase" autoComplete="off" />
        </div>
      ) : null}
      {kind === "department" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`head-${id}`} className="text-xs font-medium text-muted-foreground">
            Department head (optional)
          </label>
          <Select value={head || NONE} onValueChange={(v) => setHead(v === NONE ? "" : v)}>
            <SelectTrigger id={`head-${id}`} className="h-11 w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No head chosen</SelectItem>
              {choices.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : item ? null : <Plus aria-hidden />} {item ? "Save Changes" : `Add ${w.one}`}
      </Button>
      {item ? (
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * One screen for departments, branches or designations: add, rename, code, reorder, activate / deactivate.
 * ERPOne shared lists: the items come from Settings > Lists, so here only a department's head can be changed.
 */
export function StructureManager({ kind, items, people, listsHref }: { kind: StructureKind; items: StructureItem[]; people: Person[]; listsHref?: string | null }) {
  const router = useRouter();
  const w = STRUCTURE_WORDS[kind];
  const [editing, setEditing] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const move = (id: string, direction: "up" | "down") =>
    start(async () => {
      const r = await moveStructureAction(kind, id, direction);
      if (!r.ok) return void toast.error(r.message);
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      <p className="flex items-start gap-2 rounded-2xl border bg-secondary/40 p-4 text-sm">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <span>
          The {w.many} are the ERP&apos;s own list, shared by every module. Add, rename or switch them off in{" "}
          {listsHref ? (
            <Link href={listsHref} className="font-medium text-primary hover:underline">
              Settings &gt; Lists
            </Link>
          ) : (
            "Settings > Lists (ask your administrator)"
          )}
          .{kind === "department" ? " Here you choose each department's head for approvals." : ""}
        </span>
      </p>

      {!items.length ? (
        <p className="rounded-2xl border border-dashed bg-card p-6 text-center text-muted-foreground">No {w.many} yet. Add them in Settings &gt; Lists.</p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {items.map((it, i) => (
            <li key={it.id} className={cn("p-4", !it.isActive && "bg-secondary/30")}>
              {editing === it.id ? (
                <ItemForm kind={kind} item={it} people={people} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {it.shared ? null : <span className="flex gap-1">
                    <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${it.name} up`} disabled={pending || i === 0} onClick={() => move(it.id, "up")}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${it.name} down`} disabled={pending || i === items.length - 1} onClick={() => move(it.id, "down")}>
                      <ArrowDown aria-hidden />
                    </Button>
                  </span>}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block font-semibold", it.isActive ? "text-primary" : "text-muted-foreground")}>
                      {it.name}
                      {it.code ? <span className="ml-2 rounded-md border bg-secondary px-1.5 py-0.5 text-xs font-medium text-foreground">{it.code}</span> : null}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {it.staffCount} active {it.staffCount === 1 ? "staff member" : "staff members"}
                      {kind === "department" ? ` · Head: ${it.headName ?? "not chosen"}` : ""}
                    </span>
                  </span>
                  <StatusPill isActive={it.isActive} />
                  <span className="flex gap-4 text-sm whitespace-nowrap">
                    {kind === "department" || !it.shared ? (
                      <button type="button" onClick={() => setEditing(it.id)} className="font-medium text-primary hover:underline">
                        {it.shared ? "Choose head" : "Edit"}
                      </button>
                    ) : null}
                    {it.shared ? null : <ActiveToggle isActive={it.isActive} what={w.one} change={(isActive) => setStructureActiveAction(kind, it.id, isActive)} />}
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">Switching one off only leaves it out of new choices. Staff and requests that already use it keep it.</p>
    </div>
  );
}
