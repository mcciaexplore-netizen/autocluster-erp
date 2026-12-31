"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AgreementTag } from "@/components/admin/ui";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveIncubateeAction } from "@/lib/actions/incubation";
import { rupees } from "@/lib/admin/format";
import { formatDate } from "@/lib/format";
import type { IncubateesView } from "@/lib/incubation-data";
import { PROFILE_STATUS, type ProfileStatus } from "@/lib/incubation/rules";
import { Box, DepositTag, Pick, ProfileTag } from "./ui";

export const EMPTY = { name: "", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "", founders: "", sector: "", stage: "", startupNo: "", about: "", mentor: "", joinedOn: "" };

export function IncubateeForm({ id, value, stages, onClose, onCreated }: { id: string | null; value: typeof EMPTY; stages: string[]; onClose: () => void; onCreated?: (id: string) => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState(value);
  const set = (p: Partial<typeof EMPTY>) => setV((x) => ({ ...x, ...p }));
  const list = v.stage && !stages.includes(v.stage) ? [v.stage, ...stages] : stages;
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={id ? "Change the details" : "New incubatee"} submitLabel={id ? "Save" : "Add the incubatee"} pending={pending} onSubmit={() => run(() => saveIncubateeAction(id, v), "Saved", (r) => { onClose(); onCreated?.(r.id); })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Box v={v} set={set} k="name" label="Name of the start-up" max={120} />
        <Box v={v} set={set} k="joinedOn" label="With us from" type="date" />
        <Box v={v} set={set} k="founders" label="Founders" optional />
        <Box v={v} set={set} k="contactName" label="Contact person" optional />
        <Box v={v} set={set} k="phone" label="Phone" max={40} optional />
        <Box v={v} set={set} k="email" label="Email" max={120} optional />
        <Box v={v} set={set} k="sector" label="Sector" max={120} optional helper="For example electric vehicles." />
        <Pick v={v} set={set} k="stage" label="Stage" empty="Not chosen" options={list.map((s) => ({ value: s, label: s }))} optional />
        <Box v={v} set={set} k="mentor" label="Mentor" optional />
        <Box v={v} set={set} k="startupNo" label="Start-up recognition number (DPIIT)" max={40} optional />
        <Box v={v} set={set} k="pan" label="PAN" max={10} optional />
        <Box v={v} set={set} k="gstin" label="GST number" max={15} optional helper="Printed on the rent bills. Add it before the first bill." />
      </div>
      <Box v={v} set={set} k="address" label="Address" max={2000} rows={2} optional />
      <Box v={v} set={set} k="about" label="What they do" max={2000} rows={3} optional />
    </FormDialog>
  );
}

export function IncubateeList({ data }: { data: IncubateesView }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [status, setStatus] = useState<ProfileStatus | "">("ACTIVE");
  const f = find.trim().toLowerCase();
  const rows = data.rows.filter((r) => (!f || `${r.name} ${r.sector}`.toLowerCase().includes(f)) && (!status || r.status === status));
  return (
    <div>
      <PageHeader title="Incubatees" actions={data.manage ? <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden /> New incubatee</Button> : null} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <input type="search" aria-label="Find an incubatee" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name or sector" className={fieldCls} autoComplete="off" />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ProfileStatus | "")} className={fieldCls}>
          <option value="">Everyone</option>
          {(Object.keys(PROFILE_STATUS) as ProfileStatus[]).map((s) => <option key={s} value={s}>{PROFILE_STATUS[s]}</option>)}
        </select>
      </div>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/incubation/${r.id}`} className="flex flex-col gap-1.5 p-4 hover:bg-secondary/50">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 text-base font-semibold text-primary wrap-anywhere">{r.name}</span>
                  {r.status === "ACTIVE" ? null : <ProfileTag status={r.status} />}
                  {r.openRequests ? <Tag tone="info">{r.openRequests} open request{r.openRequests === 1 ? "" : "s"}</Tag> : null}
                </span>
                <span className="text-sm text-muted-foreground wrap-anywhere">{[r.sector, r.stage, `with us from ${formatDate(r.joinedOn)}`].filter(Boolean).join(" · ")}</span>
                {r.agreements.map((a) => (
                  <span key={a.id} className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere">
                    {a.space}, {rupees(a.rentNowPaise)} a month <AgreementTag state={a.state} /> {a.deposit ? <DepositTag status={a.deposit} /> : null}
                  </span>
                ))}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "Nobody matches." : "No incubatees yet."}</p>
      )}
      {adding ? <IncubateeForm id={null} value={{ ...EMPTY, joinedOn: data.today }} stages={data.stages} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/incubation/${id}`)} /> : null}
    </div>
  );
}
