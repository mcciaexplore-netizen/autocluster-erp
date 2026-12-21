"use client";

import { Building2, Columns3, Factory, FolderKanban, PauseCircle, XCircle } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DateRangeFilter } from "@/components/common/date-range-filter";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { openProjectAction } from "@/lib/actions/projects";
import { inRange, type DateRange } from "@/lib/date-ranges";
import { formatDate } from "@/lib/format";
import type { BoardCard, BoardData } from "@/lib/projects-data";
import { cn } from "@/lib/utils";
import { PromiseTag, Tag, useAct } from "./ui";

const selectCls = "h-11 w-full max-w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type StatusFilter = "open" | "cancelled" | "closed" | "all";

/** The Project board: one column per board column (Settings > Projects), a card per project. Filters work on this page without reloading it. */
export function BoardView({ data }: { data: BoardData }) {
  const [person, setPerson] = useState("");
  const [dept, setDept] = useState("");
  const [kind, setKind] = useState<"" | "in" | "out">("");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [range, setRange] = useState<DateRange | null>(null);

  const shown = useMemo(
    () =>
      data.cards.filter((c) => {
        if (status === "open" ? c.status !== "ACTIVE" && c.status !== "ON_HOLD" : status === "cancelled" ? c.status !== "CANCELLED" : status === "closed" ? c.status !== "CLOSED" : false) return false;
        if (person && !c.people.includes(person)) return false;
        if (dept && !c.deptCodes.includes(dept)) return false;
        if (kind === "in" && c.isOutsourced) return false;
        if (kind === "out" && !c.isOutsourced) return false;
        if (range && !inRange(c.promiseDate, range)) return false;
        return true;
      }),
    [data.cards, person, dept, kind, status, range],
  );
  const filtered = !!(person || dept || kind || range || status !== "open");
  const byColumn = (key: string) => shown.filter((c) => c.columnKey === key);

  return (
    <div className="flex flex-col gap-5">
      <WaitingToOpen data={data} />
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          Person
          <select className={selectCls} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {data.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          Department
          <select className={selectCls} value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">All departments</option>
            {data.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} - {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          In-house or outsourced
          <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as "" | "in" | "out")}>
            <option value="">Both</option>
            <option value="in">In-house</option>
            <option value="out">Outsourced</option>
          </select>
        </label>
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          Show
          <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="open">Active and on hold</option>
            <option value="cancelled">Cancelled</option>
            <option value="closed">Closed</option>
            <option value="all">All</option>
          </select>
        </label>
        <DateRangeFilter label="Promise date" value={range} onChange={setRange} quickDays />
        {filtered ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            onClick={() => {
              setPerson("");
              setDept("");
              setKind("");
              setStatus("open");
              setRange(null);
            }}
          >
            Clear all filters
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Showing {shown.length} of {data.cards.length} {data.cards.length === 1 ? "project" : "projects"}.
      </p>
      {!data.columns.length ? (
        <EmptyState icon={Columns3} title="The board has no columns yet" description="An admin sets the columns in Settings > Projects." />
      ) : !data.cards.length ? (
        <EmptyState icon={FolderKanban} title="No projects yet" description="A project opens when a customer confirms an enquiry with a PO, an email or an advance." />
      ) : (
        <div data-board-scroll className="relative flex w-full max-w-full min-w-0 gap-4 overflow-x-auto overscroll-x-contain pb-3" role="list" aria-label="Project board columns">
          {data.columns.map((col) => {
            const cards = byColumn(col.key);
            return (
              <section key={col.key} role="listitem" aria-label={col.name} className="flex w-72 shrink-0 flex-col gap-3 rounded-2xl border bg-secondary/40 p-3">
                <h2 className="flex items-start justify-between gap-2 px-1 font-semibold text-primary [overflow-wrap:anywhere]" title={col.name}>
                  <span className="min-w-0">{col.name}</span>
                  <span className="shrink-0 rounded-full bg-card px-2.5 py-0.5 text-sm font-medium text-muted-foreground">{cards.length}</span>
                </h2>
                {cards.length ? cards.map((c) => <Card key={c.id} c={c} />) : <p className="rounded-xl border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Nothing here</p>}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Card({ c }: { c: BoardCard }) {
  const dim = c.status === "CANCELLED";
  return (
    <Link href={`/projects/${c.id}`} className={cn("flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs wrap-anywhere transition-colors hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50", dim && "opacity-70")}>
      <div className="flex items-start justify-between gap-2">
        <span className={cn("font-semibold text-primary", dim && "line-through")}>{c.ref}</span>
        {c.isOutsourced ? (
          <Tag tone="info">
            <Factory className="mr-1 size-3" aria-hidden /> Outsourced
          </Tag>
        ) : null}
      </div>
      <p className="text-sm font-medium">{c.company}</p>
      {c.stepName ? <p className="text-sm text-muted-foreground">Now: {c.stepName}</p> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {c.promiseDate ? (
          <span className="text-sm">
            Promise: <strong>{formatDate(c.promiseDate)}</strong>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">No promise date yet</span>
        )}
        <PromiseTag promise={c.promise} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {c.deptCodes.map((d) => (
          <Tag key={d}>
            <Building2 className="mr-1 size-3" aria-hidden /> {d}
          </Tag>
        ))}
        {c.status === "ON_HOLD" ? (
          <Tag tone="hold">
            <PauseCircle className="mr-1 size-3" aria-hidden /> On hold
          </Tag>
        ) : null}
        {c.status === "CANCELLED" ? (
          <Tag tone="cancelled">
            <XCircle className="mr-1 size-3" aria-hidden /> Cancelled
          </Tag>
        ) : null}
        {c.status === "CLOSED" ? <Tag tone="closed">Closed</Tag> : null}
        {c.cancelAsked ? <Tag tone="hold">Cancellation asked</Tag> : null}
        {c.special ? <Tag tone="special">Special issue</Tag> : null}
      </div>
      {c.ownerName ? <p className="text-xs text-muted-foreground">With {c.ownerName}</p> : null}
    </Link>
  );
}

/** Confirmed enquiries that did not open a project by themselves (the project steps were not set up then). */
function WaitingToOpen({ data }: { data: BoardData }) {
  const { pending, run } = useAct();
  if (!data.waitingToOpen.length) return null;
  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950" aria-label="Confirmed enquiries without a project">
      <h2 className="mb-2 font-semibold">Confirmed, waiting for a project ({data.waitingToOpen.length})</h2>
      <ul className="flex flex-col gap-2">
        {data.waitingToOpen.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              <Link href={`/crm/enquiries/${l.id}`} className="font-medium underline-offset-4 hover:underline">
                {l.leadNo}
              </Link>{" "}
              {l.company} - {l.title}
            </span>
            {data.canOpen ? (
              <Button type="button" size="sm" disabled={pending} onClick={() => run(() => openProjectAction(l.id), "Project opened.", () => undefined)}>
                Open project
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs">If opening fails, the message says what is missing (for example the project steps in Settings &gt; CRM).</p>
    </section>
  );
}
