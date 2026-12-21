"use client";

import { FileText, Plus, ScrollText } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { FileDropzone } from "@/components/common/file-dropzone";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Labelled, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { addPurchaseContractAction, endPurchaseContractAction } from "@/lib/actions/purchase-contracts";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { CONTRACT_STATUS_LABEL, emptyContractInput, isContractStatus, type ContractInput } from "@/lib/purchase/contracts";
import type { ContractRow, ContractsPageView } from "@/lib/purchase/extras-views";

const TONE = { WAITING: "soon", ACTIVE: "ok", REJECTED: "late", ENDED: "cancelled", CANCELLED: "cancelled" } as const;

function AddDialog({ data, uploadEnv, onOpenChange }: { data: ContractsPageView; uploadEnv: BlobEnv; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [v, setV] = useState<ContractInput>(emptyContractInput());
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const set = (k: keyof ContractInput, val: string) => setV((x) => ({ ...x, [k]: val }));
  async function submit() {
    const reason = await askReason({ title: "Send this contract for approval?", description: "Say why this vendor is on a fixed rate. The approvers see it.", confirmLabel: "Send for approval" });
    if (!reason) return;
    run(() => addPurchaseContractAction({ ...v, fileId: file?.id ?? null }, reason), "Sent for approval.", () => onOpenChange(false));
  }
  return (
    <>
      {reasonDialog}
      <FormDialog open onOpenChange={onOpenChange} title="A fixed-rate contract" description="A vendor you have agreed a fixed rate with for a set period. Once approved, orders to them need no new quotation or PCS." pending={pending} wide onSubmit={submit} submitLabel="Continue">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Vendor" hint="Only approved vendors are listed.">
            <select className={selectCls} value={v.vendorId} onChange={(e) => set("vendorId", e.target.value)}>
              <option value="">Choose the vendor</option>
              {data.vendors.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Department" hint="Empty means every department.">
            <select className={selectCls} value={v.deptCode} onChange={(e) => set("deptCode", e.target.value)}>
              <option value="">All departments</option>
              {data.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Title" className="sm:col-span-2">
            <input className={fieldCls} maxLength={200} value={v.title} onChange={(e) => set("title", e.target.value)} placeholder="CNC job work, 2027" />
          </Labelled>
          <Labelled label="Fixed rate (Rs)" hint="Before GST. Leave empty and write the pricing below if there is no single rate.">
            <input className={fieldCls} inputMode="decimal" maxLength={20} value={v.rate} onChange={(e) => set("rate", e.target.value)} />
          </Labelled>
          <Labelled label="Per" hint="What the rate is for: hour, piece, kg.">
            <input className={fieldCls} maxLength={30} value={v.unit} onChange={(e) => set("unit", e.target.value)} />
          </Labelled>
          <Labelled label="Valid from">
            <input type="date" className={fieldCls} value={v.validFrom} onChange={(e) => set("validFrom", e.target.value)} />
          </Labelled>
          <Labelled label="Valid until">
            <input type="date" className={fieldCls} value={v.validTo} onChange={(e) => set("validTo", e.target.value)} />
          </Labelled>
          <Labelled label="What it covers" className="sm:col-span-2">
            <textarea className={textareaCls} rows={3} maxLength={2000} value={v.scope} onChange={(e) => set("scope", e.target.value)} />
          </Labelled>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-base font-medium">The signed contract (optional)</span>
            {file ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                  <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{file.name}</span>
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setFile(null)}>
                  Remove
                </Button>
              </div>
            ) : (
              <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setFile(f[0] ? { id: f[0].id, name: f[0].name } : null)} />
            )}
          </div>
        </div>
      </FormDialog>
    </>
  );
}

function ContractCard({ c, canEnd }: { c: ContractRow; canEnd: boolean }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  async function end() {
    const reason = await askReason({ title: `End the contract "${c.title}" early?`, description: "Orders already made under it stay as they are. Please say why.", confirmLabel: "End it" });
    if (!reason) return;
    run(() => endPurchaseContractAction(c.id, reason), "Ended.");
  }
  const status = isContractStatus(c.status) ? c.status : "CANCELLED";
  return (
    <li className="rounded-2xl border bg-card p-4">
      {reasonDialog}
      <div className="flex flex-wrap items-center gap-2">
        <strong className="wrap-anywhere text-base">{c.title}</strong>
        <Tag tone={TONE[status]}>{CONTRACT_STATUS_LABEL[status]}</Tag>
        {c.inForce ? <Tag tone="ok">In force today</Tag> : null}
      </div>
      <p className="mt-1 text-sm">
        {c.vendorName} · {c.deptName ?? "All departments"} · {formatDate(c.validFrom)} to {formatDate(c.validTo)}
        {c.rate != null ? ` · ${formatINR(Math.round(Number(c.rate) * 100))} per ${c.unit || "unit"}` : ""}
      </p>
      {c.scope ? <p className="mt-1 text-sm whitespace-pre-line wrap-anywhere">{c.scope}</p> : null}
      {c.waitingFor ? <p className="mt-1 text-sm text-muted-foreground">Waiting for: {c.waitingFor}</p> : null}
      {c.endedReason ? <p className="mt-1 text-sm text-muted-foreground">Ended early: {c.endedReason}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>Written by {c.createdByName || "-"}</span>
        {c.file ? (
          <a href={`/api/files/${c.file.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline">
            <FileText className="size-4" aria-hidden /> {c.file.name}
          </a>
        ) : null}
        {canEnd && c.status === "ACTIVE" ? (
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={end}>
            End early
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** Fixed-rate contracts with vendors for a set period (approval row 17). While one is in force, an order to that vendor needs no new quotation or PCS. */
export function ContractsView({ data, uploadEnv }: { data: ContractsPageView; uploadEnv: BlobEnv }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Rate contracts"
        description="Vendors on a fixed rate for a set period. An order to such a vendor, while the contract is in force, needs no new quotation or PCS."
        actions={
          data.can.add ? (
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a contract
            </Button>
          ) : null
        }
      />
      {data.can.askNote ? <p className="mb-4 rounded-xl border bg-secondary/50 px-4 py-3 text-base">{data.can.askNote}</p> : null}
      {data.rows.length ? (
        <ul className="flex flex-col gap-3">
          {data.rows.map((c) => (
            <ContractCard key={c.id} c={c} canEnd={data.can.end} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={ScrollText} title="No rate contracts yet" description="When a vendor is agreed on a fixed rate for a period, write the contract here and send it for approval." />
      )}
      {adding ? <AddDialog data={data} uploadEnv={uploadEnv} onOpenChange={(o) => setAdding(o)} /> : null}
    </>
  );
}
