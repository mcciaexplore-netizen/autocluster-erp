"use client";

import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls, FormDialog, stamp, useAct } from "@/components/projects/ui";
import { ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { addServiceRequestAction, moveServiceRequestAction, resendServiceRequestAction } from "@/lib/actions/incubation";
import type { RequestView, ServiceRequestsView } from "@/lib/incubation-data";
import { Box, Pick, RequestTag } from "./ui";

type Category = ServiceRequestsView["categories"][number];
const option = (c: Category) => ({ value: String(c.id), label: `${c.name} (goes to ${c.dept})` });

export function RequestDialog({ incubatees, tenantId = "", categories, onClose }: { incubatees?: { id: string; name: string }[]; tenantId?: string; categories: Category[]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ tenantId, categoryId: "", details: "" });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="New service request" description="The head of the department it goes to gets a bell notice." submitLabel="Send" pending={pending} onSubmit={() => run(() => addServiceRequestAction({ ...v, categoryId: v.categoryId ? Number(v.categoryId) : null }), "Request sent", onClose)}>
      {incubatees ? <Pick v={v} set={set} k="tenantId" label="Incubatee" empty="Choose the incubatee" options={incubatees.map((i) => ({ value: i.id, label: i.name }))} /> : null}
      <Pick v={v} set={set} k="categoryId" label="What they need" empty="Choose" options={categories.map(option)} />
      <Box v={v} set={set} k="details" label="Details" max={2000} rows={4} />
    </FormDialog>
  );
}

function ResendDialog({ r, categories, onClose }: { r: RequestView; categories: Category[]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ categoryId: String(r.categoryId) });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Send to another department" submitLabel="Send" pending={pending} onSubmit={() => run(() => resendServiceRequestAction(r.id, Number(v.categoryId)), "Request sent", onClose)}>
      <Pick v={v} set={(p) => setV((x) => ({ ...x, ...p }))} k="categoryId" label="What they need" empty="Choose" options={categories.map(option)} />
    </FormDialog>
  );
}

export function RequestCard({ r, manage, categories, showName, marked }: { r: RequestView; manage: boolean; categories: Category[]; showName?: boolean; marked?: boolean }) {
  const { pending, run } = useAct();
  const [ask, setAsk] = useState<"DONE" | "CANCELLED" | "SEND" | null>(null);
  const open = r.status === "OPEN" || r.status === "IN_PROGRESS";
  const close = () => setAsk(null);
  return (
    <li className={`flex flex-col gap-2 rounded-xl border bg-card p-3 ${marked ? "border-primary" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 text-base font-semibold wrap-anywhere">{showName ? (manage ? <Link href={`/incubation/${r.tenantId}`} className="text-primary underline-offset-2 hover:underline">{r.tenant}</Link> : r.tenant) : null}{showName ? ": " : ""}{r.category}</p>
        <RequestTag status={r.status} />
      </div>
      <p className="text-base whitespace-pre-line wrap-anywhere">{r.details}</p>
      {r.outcome ? <p className="text-sm whitespace-pre-line wrap-anywhere"><span className="font-medium">{r.status === "DONE" ? "What was done:" : "Why:"}</span> {r.outcome}</p> : null}
      <p className="text-sm text-muted-foreground wrap-anywhere">{r.number} · {open ? `with ${r.dept}` : r.dept} · asked by {r.by}, {stamp(r.at)}{r.closedAt ? ` · closed ${stamp(r.closedAt)}` : ""}</p>
      {open && r.work ? (
        <div className="flex flex-wrap gap-2">
          {r.status === "OPEN" ? <Button type="button" disabled={pending} onClick={() => run(() => moveServiceRequestAction(r.id, "IN_PROGRESS", ""), "Saved")}>Start work</Button> : null}
          <Button type="button" variant={r.status === "OPEN" ? "outline" : "default"} onClick={() => setAsk("DONE")}>Mark as done</Button>
          {manage ? <Button type="button" variant="outline" onClick={() => setAsk("SEND")}>Send to another department</Button> : null}
          {manage ? <Button type="button" variant="ghost" onClick={() => setAsk("CANCELLED")}>Cancel it</Button> : null}
        </div>
      ) : null}
      {ask === "DONE" ? <ReasonDialog title="Mark as done" label="What was done" submitLabel="Mark as done" okMessage="Marked as done" act={(n) => moveServiceRequestAction(r.id, "DONE", n)} onClose={close} /> : null}
      {ask === "CANCELLED" ? <ReasonDialog title="Cancel this request" submitLabel="Cancel the request" okMessage="Request cancelled" act={(n) => moveServiceRequestAction(r.id, "CANCELLED", n)} onClose={close} /> : null}
      {ask === "SEND" ? <ResendDialog r={r} categories={categories} onClose={close} /> : null}
    </li>
  );
}

export function ServiceRequests({ data, open }: { data: ServiceRequestsView; open?: string }) {
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState("open");
  const isOpen = (r: RequestView) => r.status === "OPEN" || r.status === "IN_PROGRESS";
  const rows = data.rows.filter((r) => (show === "all" || isOpen(r) || r.id === open)).sort((a, b) => Number(b.id === open) - Number(a.id === open) || Number(isOpen(b)) - Number(isOpen(a)));
  return (
    <div>
      <PageHeader title="Service requests" description={data.all ? "What the incubatees asked for, and the department it went to." : "What the incubatees asked your department for."} actions={data.manage ? <Button type="button" onClick={() => setAdding(true)}>New request</Button> : null} />
      <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className={`${fieldCls} mb-4 sm:max-w-xs`}>
        <option value="open">Open requests</option>
        <option value="all">All requests</option>
      </select>
      {rows.length ? <ul className="flex flex-col gap-3">{rows.map((r) => <RequestCard key={r.id} r={r} manage={data.manage} categories={data.categories} showName marked={r.id === open} />)}</ul> : <p className="rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "No open requests." : "No service requests yet."}</p>}
      {adding ? <RequestDialog incubatees={data.incubatees} categories={data.categories} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
