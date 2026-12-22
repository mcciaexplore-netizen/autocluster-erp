"use client";

import { Download, FileText, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { ItemPicker } from "@/components/inventory/pickers";
import { fieldCls, stamp, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { acceptGrnAction, askEmergencyGrnAction, askGrnReversalAction, cancelGrnAction, createGrnAction, saveGrnAction } from "@/lib/actions/purchase-grn";
import type { ActionResult } from "@/lib/actions/run-action";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { emptyGrnLine, grnValuePaise, INSPECTION_LABEL, INSPECTION_RESULTS, lineValuePaise } from "@/lib/purchase/grn";
import { LIMIT } from "@/lib/purchase/limits";
import type { GrnLineView, GrnPageView } from "@/lib/purchase/views";
import { GrnStateTag } from "./chrome";

const NOTE = "rounded-xl border px-4 py-3 text-base";
const rs = (p: number) => formatINR(p);
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

type Line = GrnLineView;
type UploadedChip = { id: string; name: string };

const blankLine = (): Line => ({ ...emptyGrnLine(), ordered: null, alreadyAccepted: null, remaining: null, trackBatches: false });

interface LineRowProps {
  i: number;
  l: Line;
  items: GrnPageView["items"];
  editable: boolean;
  emergency: boolean;
  canRemove: boolean;
  onChange: (i: number, patch: Partial<Line>) => void;
  onRemove: (i: number) => void;
}

/** One line of the receipt, as a card that becomes a row of boxes on a wide screen. Kept outside GrnForm: a component made inside another resets itself on every render. */
function LineRow({ i, l, items, editable, emergency, canRemove, onChange, onRemove }: LineRowProps) {
  const value = lineValuePaise({ acceptedQty: l.acceptedQty || "0", rate: l.rate || "0" });
  const batch = l.trackBatches || !!items.find((x) => x.id === l.itemId)?.trackBatches;
  const setReceived = (v: string) => onChange(i, { receivedQty: v, acceptedQty: v.trim() === "" ? "" : fmt(Math.max(0, Number(v) - Number(l.rejectedQty || 0))) });
  const setRejected = (v: string) => onChange(i, { rejectedQty: v, acceptedQty: l.receivedQty.trim() === "" ? l.acceptedQty : fmt(Math.max(0, Number(l.receivedQty) - Number(v || 0))) });
  return (
    <li className="rounded-xl border p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium wrap-anywhere">{l.description || `Line ${i + 1}`}</p>
          {l.ordered != null ? (
            <p className="text-sm text-muted-foreground">
              Ordered {l.ordered} {l.unit} · already accepted {l.alreadyAccepted ?? "0"} · still to come {l.remaining ?? "0"}
            </p>
          ) : null}
          {l.orderLineId && !l.itemId ? <p className="text-sm text-muted-foreground">Not from the item list, so it is recorded but not added to stock.</p> : null}
        </div>
        {editable && emergency && canRemove ? (
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => onRemove(i)}>
            <Trash2 aria-hidden /> Remove
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-12">
        {editable && emergency ? (
          <div className="md:col-span-12">
            <ItemPicker
              items={items}
              value={l.itemId ?? ""}
              label={`Item for line ${i + 1}`}
              onChange={(id) => {
                const it = items.find((x) => x.id === id);
                if (it) onChange(i, { itemId: it.id, description: it.name, unit: it.unit, trackBatches: it.trackBatches });
              }}
            />
          </div>
        ) : null}
        <Labelled label={`Received${l.unit ? ` (${l.unit})` : ""}`} className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.receivedQty} maxLength={14} disabled={!editable} onChange={(e) => setReceived(e.target.value)} />
        </Labelled>
        <Labelled label="Rejected" className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.rejectedQty} maxLength={14} disabled={!editable} onChange={(e) => setRejected(e.target.value)} />
        </Labelled>
        <Labelled label="Accepted" className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.acceptedQty} maxLength={14} disabled={!editable} onChange={(e) => onChange(i, { acceptedQty: e.target.value })} />
        </Labelled>
        {emergency ? (
          <Labelled label="Rate (Rs, before tax)" className="md:col-span-3">
            <input className={fieldCls} inputMode="decimal" value={l.rate} maxLength={20} disabled={!editable} onChange={(e) => onChange(i, { rate: e.target.value })} />
          </Labelled>
        ) : (
          <p className="self-end pb-2 text-base md:col-span-3">
            Accepted value: <strong>{rs(value)}</strong>
          </p>
        )}
        {batch ? (
          <>
            <Labelled label="Batch number" className="md:col-span-6">
              <input className={fieldCls} value={l.batchNo} maxLength={60} disabled={!editable} onChange={(e) => onChange(i, { batchNo: e.target.value })} />
            </Labelled>
            <Labelled label="Expiry date" className="md:col-span-6">
              <input className={fieldCls} type="date" value={l.expiryDate} disabled={!editable} onChange={(e) => onChange(i, { expiryDate: e.target.value })} />
            </Labelled>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** A file chip with a Remove button, and the drag-and-drop box when it can be changed. Outside GrnForm for the same reason as LineRow. */
function FileSlot({ file, editable, env, onChange, label }: { file: UploadedChip | null; editable: boolean; env: BlobEnv; onChange: (f: UploadedChip | null) => void; label: string }) {
  return (
    <div>
      {file ? (
        <p className="mb-2 flex flex-wrap items-center gap-2">
          <a href={`/api/files/${file.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
            <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{file.name}</span>
          </a>
          {editable ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              Remove
            </Button>
          ) : null}
        </p>
      ) : (
        <p className="mb-2 text-sm text-muted-foreground">{editable ? `No ${label} added yet.` : `No ${label}.`}</p>
      )}
      {editable && !file ? <FileDropzone env={env} multiple={false} onUploaded={(up) => up[0] && onChange({ id: up[0].id, name: up[0].name })} /> : null}
    </div>
  );
}

export function GrnForm({ data, uploadEnv }: { data: GrnPageView; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [confirmDialog, confirm] = useConfirm();
  const [v, setV] = useState(data.values);
  const [lines, setLines] = useState<Line[]>(data.lines);
  const [challan, setChallan] = useState<UploadedChip | null>(data.challanFile);
  const [inspection, setInspection] = useState<UploadedChip | null>(data.inspectionFile);
  const isNew = data.id === "new";
  const editable = data.can.edit;
  const emergency = data.emergency;
  const set = (k: keyof typeof v, val: string) => setV((x) => ({ ...x, [k]: val }));
  const setLine = (i: number, patch: Partial<Line>) => setLines((x) => x.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines((x) => x.filter((_, j) => j !== i));
  const value = grnValuePaise(lines.map((l) => ({ acceptedQty: l.acceptedQty || "0", rate: l.rate || "0" })));
  const overLimit = emergency && value > data.limitPaise;

  function addLine() {
    if (lines.length >= LIMIT.lines) {
      toast.error(`A receipt can have up to ${LIMIT.lines} lines.`);
      return;
    }
    setLines((x) => [...x, blankLine()]);
  }

  const payload = () => ({
    orderId: data.order?.id ?? null,
    vendorId: v.vendorId,
    deptCode: v.deptCode,
    receivedOn: v.receivedOn,
    challanNo: v.challanNo,
    challanDate: v.challanDate,
    billNo: v.billNo,
    billDate: v.billDate,
    challanFileId: challan?.id ?? "",
    inspectionResult: v.inspectionResult,
    inspectionRemark: v.inspectionRemark,
    inspectionFileId: inspection?.id ?? "",
    note: v.note,
    lines: lines.map((l) => ({ orderLineId: l.orderLineId, itemId: l.itemId, description: l.description, unit: l.unit, receivedQty: l.receivedQty, acceptedQty: l.acceptedQty, rejectedQty: l.rejectedQty, rate: l.rate, batchNo: l.batchNo, expiryDate: l.expiryDate })),
  });

  /** Saves the receipt (starting it when it is new). Gives back the id. */
  async function persist(): Promise<ActionResult<{ id: string }>> {
    const saved = isNew ? await createGrnAction(payload()) : await saveGrnAction(data.id, payload());
    return saved.ok ? { ok: true, data: { id: saved.data.id } } : saved;
  }

  function save() {
    run(persist, "Saved.", (r) => {
      if (isNew) router.replace(`/purchase/grn/${r.id}`);
    });
  }

  async function saveAndAccept() {
    const ok = await confirm({
      title: "Accept these goods into stock?",
      description: "The accepted quantities are added to Inventory now. A mistake afterwards is put right only by a reversal, which needs approval.",
      confirmLabel: "Accept into stock",
    });
    if (!ok) return;
    run(async (): Promise<ActionResult<{ id: string }>> => {
      const saved = await persist();
      if (!saved.ok) return saved;
      // Saved but not accepted: go to the saved receipt, so a second try does not make a second one.
      if (isNew) router.replace(`/purchase/grn/${saved.data.id}`);
      return acceptGrnAction(saved.data.id);
    }, "Accepted into stock.");
  }

  async function saveAndAsk() {
    const reason = await askReason({ title: "Send this emergency receipt for approval?", description: "Say why the goods were needed at once. The head of the department and then Accounts or the AGM approve. The goods go into stock when it is approved.", confirmLabel: "Send for approval" });
    if (!reason) return;
    run(async (): Promise<ActionResult<{ requestId: string }>> => {
      const saved = await persist();
      if (!saved.ok) return saved;
      if (isNew) router.replace(`/purchase/grn/${saved.data.id}`);
      return askEmergencyGrnAction(saved.data.id, reason);
    }, "Sent for approval.");
  }

  async function cancel() {
    const reason = await askReason({ title: "Cancel this receipt?", description: "The receipt is kept, marked Cancelled. Please say why.", confirmLabel: "Cancel the receipt" });
    if (!reason) return;
    run(() => cancelGrnAction(data.id, reason), "The receipt is cancelled.");
  }

  async function reverse() {
    const reason = await askReason({
      title: "Ask to reverse this receipt?",
      description: "The goods are taken out of stock again by a stock adjustment, once the head of the department and the AGM approve it. The receipt is kept, marked Reversed. Please say why.",
      confirmLabel: "Ask to reverse",
    });
    if (!reason) return;
    run(() => askGrnReversalAction(data.id, reason), "The reversal was sent for approval.");
  }

  return (
    <>
      {reasonDialog}
      {confirmDialog}
      <PageHeader
        title={isNew ? (emergency ? "New emergency goods receipt" : "New goods receipt") : `${data.grnNo ?? "Goods receipt"}${emergency ? " (emergency)" : ""}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {isNew ? null : <GrnStateTag status={data.status} />}
            {data.vendor ? <span className="wrap-anywhere">From {data.vendor.name}</span> : null}
            {data.order ? (
              <Link href={`/purchase/orders/${data.order.id}`} className="text-primary underline-offset-2 hover:underline">
                {data.order.poNo}
              </Link>
            ) : null}
            {data.deptName ? <span>{data.deptName}</span> : null}
          </span>
        }
        actions={isNew ? null : <HistoryButton kind="pur_grn" id={data.id} name={data.grnNo ?? undefined} />}
      />

      {data.notices.map((n) => (
        <p key={n} className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          {n}
        </p>
      ))}
      {emergency && (isNew || editable) ? (
        <p className={`${NOTE} mb-4 bg-secondary/50`}>
          An emergency receipt is for goods needed at once, with no purchase order. It can be up to {rs(data.limitPaise)} (the limit in Settings). The head of the department and then Accounts or the AGM approve it, and the goods go into stock when it is approved. Value now: <strong className={overLimit ? "text-red-700" : ""}>{rs(value)}</strong>
          {overLimit ? ". This is above the limit, so it cannot be saved." : "."}
        </p>
      ) : null}
      {data.waiting ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          {data.status === "REVERSAL_ASKED" ? "The reversal is waiting for approval" : "Waiting for approval"}. {data.waiting.line}. {data.status === "REVERSAL_ASKED" ? "The goods stay in stock until it is approved." : "It cannot be changed while it waits."} To withdraw it, use My approvals.
        </p>
      ) : null}
      {data.status === "REJECTED" ? (
        <p className={`${NOTE} mb-4 border-red-300 bg-red-50 text-red-950`}>
          This receipt was not approved{data.answer ? ` by ${data.answer.by} on ${stamp(data.answer.at)}` : ""}.{data.answer?.reason ? ` Reason: ${data.answer.reason}.` : ""} Nothing went into stock. Change it and send it again, or cancel it.
        </p>
      ) : null}
      {data.status === "ACCEPTED" ? (
        <p className={`${NOTE} mb-4 border-emerald-300 bg-emerald-50 text-emerald-950`}>
          Accepted{data.acceptedAt ? ` on ${formatDate(data.acceptedAt)}` : ""}.{" "}
          {data.stockRecord ? `The goods went into stock (Inventory record ${data.stockRecord}).` : "Nothing was accepted into stock."} {data.answer?.action === "REJECT" && data.reversalReason == null ? "A request to reverse it was not approved, so it stands. " : ""}
          {data.can.reverseNote ?? ""}
        </p>
      ) : null}
      {data.status === "REVERSED" ? (
        <p className={`${NOTE} mb-4 bg-secondary/50`}>
          Reversed{data.reversalReason ? `: ${data.reversalReason}` : ""}. The goods were taken out of stock again{data.reversalRecord ? ` (Inventory record ${data.reversalRecord})` : ""}. The receipt is kept with its history.
        </p>
      ) : null}
      {data.status === "CANCELLED" ? <p className={`${NOTE} mb-4 bg-secondary/50`}>This receipt was cancelled. It is kept with its history.</p> : null}

      <div className="flex flex-col gap-5">
        <Panel title="Delivery">
          <div className="grid gap-4 sm:grid-cols-2">
            {emergency ? (
              <>
                <Labelled label="Vendor" hint="An approved, active vendor. If the shop is not listed, register it first under Vendors and get the registration approved.">
                  <select className={selectCls} value={v.vendorId} disabled={!editable} onChange={(e) => set("vendorId", e.target.value)}>
                    <option value="">Choose the vendor</option>
                    {(data.vendors.length ? data.vendors : data.vendor ? [data.vendor] : []).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </Labelled>
                <Labelled label="Department" hint="Its head gives the first approval.">
                  <select className={selectCls} value={v.deptCode} disabled={!editable} onChange={(e) => set("deptCode", e.target.value)}>
                    <option value="">Choose the department</option>
                    {(data.departments.length ? data.departments : [{ code: v.deptCode, name: data.deptName }]).map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </Labelled>
              </>
            ) : null}
            <Labelled label="Received on">
              <input className={fieldCls} type="date" value={v.receivedOn} max={data.today} disabled={!editable} onChange={(e) => set("receivedOn", e.target.value)} />
            </Labelled>
            <span className="hidden sm:block" />
            <Labelled label="Vendor's challan number">
              <input className={fieldCls} value={v.challanNo} maxLength={60} disabled={!editable} onChange={(e) => set("challanNo", e.target.value)} />
            </Labelled>
            <Labelled label="Challan date">
              <input className={fieldCls} type="date" value={v.challanDate} max={data.today} disabled={!editable} onChange={(e) => set("challanDate", e.target.value)} />
            </Labelled>
            <Labelled label="Vendor's invoice number">
              <input className={fieldCls} value={v.billNo} maxLength={60} disabled={!editable} onChange={(e) => set("billNo", e.target.value)} />
            </Labelled>
            <Labelled label="Invoice date">
              <input className={fieldCls} type="date" value={v.billDate} max={data.today} disabled={!editable} onChange={(e) => set("billDate", e.target.value)} />
            </Labelled>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">The challan, or the invoice, number and date are needed to accept the goods.</p>
          <div className="mt-4">
            <p className="mb-2 text-base font-medium">Challan or invoice file</p>
            <FileSlot file={challan} editable={editable} env={uploadEnv} onChange={setChallan} label="file" />
          </div>
        </Panel>

        <Panel title="Goods">
          <ul className="flex flex-col gap-4">
            {lines.map((l, i) => (
              <LineRow key={l.orderLineId ?? `new-${i}`} i={i} l={l} items={data.items} editable={editable} emergency={emergency} canRemove={lines.length > 1} onChange={setLine} onRemove={removeLine} />
            ))}
          </ul>
          {editable && emergency ? (
            <Button type="button" variant="outline" className="mt-4" onClick={addLine}>
              <Plus aria-hidden /> Add a line
            </Button>
          ) : null}
          {!emergency && editable ? <p className="mt-4 text-sm text-muted-foreground">Write the quantity received on each line that arrived, and leave the others empty. Anything that is not accepted goes in Rejected. A short delivery leaves the order open for the rest.</p> : null}
          <p className="mt-4 text-base">
            Accepted value before tax: <strong>{rs(editable ? value : data.totalPaise)}</strong>
          </p>
        </Panel>

        <Panel title="Inspection">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Result" hint="Needed to accept the goods.">
              <select className={selectCls} value={v.inspectionResult} disabled={!editable} onChange={(e) => set("inspectionResult", e.target.value)}>
                {INSPECTION_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {INSPECTION_LABEL[r]}
                  </option>
                ))}
              </select>
            </Labelled>
            <span className="hidden sm:block" />
            <Labelled label="Remark" hint="What was checked, or what was wrong. Needed when anything is rejected or the result is not Passed." className="sm:col-span-2">
              <textarea className={textareaCls} rows={3} maxLength={LIMIT.text} value={v.inspectionRemark} disabled={!editable} onChange={(e) => set("inspectionRemark", e.target.value)} />
            </Labelled>
          </div>
          <div className="mt-4">
            <p className="mb-2 text-base font-medium">Inspection report file</p>
            <FileSlot file={inspection} editable={editable} env={uploadEnv} onChange={setInspection} label="inspection report" />
          </div>
        </Panel>

        <Panel title="Note">
          <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={v.note} disabled={!editable} aria-label="Note" onChange={(e) => set("note", e.target.value)} />
          {data.receivedByName ? <p className="mt-2 text-sm text-muted-foreground">Received by {data.receivedByName}.</p> : null}
        </Panel>
      </div>

      {data.can.edit || data.can.reverse ? (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
          {data.can.edit ? (
            <>
              <Button type="button" disabled={pending} onClick={save}>
                Save
              </Button>
              {!emergency && (isNew || data.can.accept) ? (
                <Button type="button" variant="outline" disabled={pending} onClick={saveAndAccept}>
                  <Download aria-hidden /> Save and accept into stock
                </Button>
              ) : null}
              {emergency && (isNew || data.can.ask) ? (
                <Button type="button" variant="outline" disabled={pending || overLimit} onClick={saveAndAsk}>
                  Save and send for approval
                </Button>
              ) : null}
              {!isNew && data.can.cancel ? (
                <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
                  Cancel the receipt
                </Button>
              ) : null}
            </>
          ) : null}
          {data.can.reverse ? (
            <Button type="button" variant="outline" disabled={pending} onClick={reverse}>
              Ask to reverse this receipt
            </Button>
          ) : null}
        </div>
      ) : null}
      {data.status === "ACCEPTED" && data.stockRecord ? (
        <p className="mt-4 text-sm text-muted-foreground">
          <Tag tone="ok">In stock</Tag> Inventory record {data.stockRecord}.
        </p>
      ) : null}
    </>
  );
}
