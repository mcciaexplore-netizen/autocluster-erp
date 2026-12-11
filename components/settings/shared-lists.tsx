"use client";

import { ArrowDown, ArrowUp, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { moveListItemAction, saveListItemAction } from "@/lib/actions/lists";
import { cn } from "@/lib/utils";

type Kind = "department" | "branch" | "designation";
export interface ListRow {
  key: string;
  name: string;
  code: string | null;
  isActive: boolean;
  /** Departments: a lab department (offers tests and services). */
  isLab?: boolean;
  /** Active people who have it. */
  people: number;
}

const WORDS: Record<Kind, { one: string; title: string; help: string; codeLabel?: string; codeHelp?: string }> = {
  department: {
    one: "department",
    title: "Departments",
    help: "Used for people, and by Payment Desk, HR and Approvals. Tick \"Lab department\" for the ones that offer tests and services: only those appear in quotations, the rate card, planning and website enquiry routing.",
    codeLabel: "Code",
    codeHelp: "2 to 10 letters, e.g. HR. It never changes.",
  },
  branch: { one: "branch", title: "Branches", help: "Where people work. Used by Payment Desk, HR and Approvals.", codeLabel: "Code (optional)", codeHelp: "e.g. PUNE" },
  designation: { one: "designation", title: "Designations", help: "People's job titles. Used by Payment Desk, HR and Approvals." },
};

function AddForm({ kind }: { kind: Kind }) {
  const router = useRouter();
  const w = WORDS[kind];
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [lab, setLab] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await saveListItemAction(kind, null, { name, code: code || null, ...(kind === "department" ? { isLab: lab } : {}) });
          if (!r.ok) return void setError(r.message);
          toast.success(`${name.trim()} was added.`);
          setName("");
          setCode("");
          setLab(false);
          router.refresh();
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`add-${kind}`} className="text-xs font-medium text-muted-foreground">
          New {w.one}
        </label>
        <Input id={`add-${kind}`} required value={name} onChange={(e) => setName(e.target.value)} className="w-60" autoComplete="off" />
      </div>
      {w.codeLabel ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`add-${kind}-code`} className="text-xs font-medium text-muted-foreground">
            {w.codeLabel}
          </label>
          <Input id={`add-${kind}-code`} value={code} onChange={(e) => setCode(e.target.value)} className="w-32 uppercase" autoComplete="off" title={w.codeHelp} />
        </div>
      ) : null}
      {kind === "department" ? (
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={lab} onChange={(e) => setLab(e.target.checked)} />
          Lab department
        </label>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add {w.one}
      </Button>
      {error ? (
        <p role="alert" className="w-full text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function Row({ kind, row, first, last }: { kind: Kind; row: ListRow; first: boolean; last: boolean }) {
  const router = useRouter();
  const w = WORDS[kind];
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const [code, setCode] = useState(row.code ?? "");
  const [pending, start] = useTransition();
  const save = (input: { name: string; code?: string | null; isActive?: boolean; isLab?: boolean }, done?: string) =>
    start(async () => {
      const r = await saveListItemAction(kind, row.key, input);
      if (!r.ok) return void toast.error(r.message);
      if (done) toast.success(done);
      setEditing(false);
      router.refresh();
    });
  const move = (direction: "up" | "down") =>
    start(async () => {
      const r = await moveListItemAction(kind, row.key, direction);
      if (!r.ok) return void toast.error(r.message);
      router.refresh();
    });
  return (
    <li className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 p-4", !row.isActive && "bg-secondary/30")}>
      <span className="flex gap-1">
        <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${row.name} up`} disabled={pending || first} onClick={() => move("up")}>
          <ArrowUp aria-hidden />
        </Button>
        <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${row.name} down`} disabled={pending || last} onClick={() => move("down")}>
          <ArrowDown aria-hidden />
        </Button>
      </span>
      {editing ? (
        <form
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save({ name, code: kind === "branch" ? code || null : undefined }, "Saved.");
          }}
        >
          <Input aria-label={`${w.one} name`} value={name} onChange={(e) => setName(e.target.value)} className="w-60" autoComplete="off" required />
          {kind === "branch" ? <Input aria-label="Branch code" value={code} onChange={(e) => setCode(e.target.value)} className="w-28 uppercase" autoComplete="off" /> : null}
          <Button type="submit" size="sm" disabled={pending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)} disabled={pending}>
            Cancel
          </Button>
        </form>
      ) : (
        <span className="min-w-0 flex-1">
          <span className={cn("block font-semibold", row.isActive ? "text-primary" : "text-muted-foreground")}>
            {row.name}
            {row.code ? <span className="ml-2 rounded-md border bg-secondary px-1.5 py-0.5 text-xs font-medium text-foreground">{row.code}</span> : null}
            {kind === "department" ? <span className="ml-2 text-xs font-medium text-muted-foreground">{row.isLab ? "Lab" : "Office"}</span> : null}
          </span>
          <span className="block text-sm text-muted-foreground">
            {row.people} {row.people === 1 ? "person" : "people"}
          </span>
        </span>
      )}
      {editing ? null : (
        <span className="flex items-center gap-4 text-sm whitespace-nowrap">
          <button type="button" onClick={() => setEditing(true)} className="font-medium text-primary hover:underline">
            Rename
          </button>
          {kind === "department" ? (
            <label className="flex items-center gap-2">
              <Switch checked={!!row.isLab} disabled={pending} onCheckedChange={(on) => save({ name: row.name, isLab: on }, on ? `${row.name} is a lab department.` : `${row.name} is an office department.`)} aria-label={`${row.name} is a lab department`} />
              Lab department
            </label>
          ) : null}
          <label className="flex items-center gap-2">
            <Switch checked={row.isActive} disabled={pending} onCheckedChange={(on) => save({ name: row.name, isActive: on }, on ? `${row.name} is on.` : `${row.name} is switched off.`)} aria-label={`${row.name} in use`} />
            {row.isActive ? "In use" : "Switched off"}
          </label>
        </span>
      )}
    </li>
  );
}

export function SharedListEditor({ kind, rows }: { kind: Kind; rows: ListRow[] }) {
  const w = WORDS[kind];
  return (
    <section className="rounded-2xl border bg-card" aria-labelledby={`list-${kind}`}>
      <div className="border-b p-4 sm:p-5">
        <h2 id={`list-${kind}`} className="text-lg font-semibold">
          {w.title}
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">{w.help}</p>
        <AddForm kind={kind} />
      </div>
      {rows.length ? (
        <ul className="divide-y">
          {rows.map((r, i) => (
            <Row key={r.key} kind={kind} row={r} first={i === 0} last={i === rows.length - 1} />
          ))}
        </ul>
      ) : (
        <p className="p-6 text-center text-muted-foreground">No {w.title.toLowerCase()} yet. Add the first one above.</p>
      )}
    </section>
  );
}
