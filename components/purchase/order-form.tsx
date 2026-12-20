"use client";

import { Download, ExternalLink, Mail, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { ItemPicker } from "@/components/inventory/pickers";
import { fieldCls, FormDialog, stamp, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { askAmendmentAction, askOrderAction, cancelOrderAction, closeOrderAction, createOrderAction, queueOrderEmailAction, saveOrderAction } from "@/lib/actions/purchase-orders";
import type { ActionResult } from "@/lib/actions/run-action";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { LIMIT } from "@/lib/purchase/limits";
import { describeChanges, emptyOrderLine, lineAmounts, orderTotals, type OrderInput, type OrderLineInput, type OrderSnapshot } from "@/lib/purchase/orders";
import { isPcsStatus, PCS_STATUS_LABEL } from "@/lib/purchase/pcs";
import type { OrderPageView } from "@/lib/purchase/views";
import { OrderStateTag } from "./chrome";

const NOTE = "rounded-xl border px-4 py-3 text-base";
const rs = (p: number) => formatINR(p);

interface LineRowProps {
  i: number;
  l: OrderLineInput;
  items: OrderPageView["items"];
  editable: boolean;
  canRemove: boolean;
  accepted: string | null;
  onChange: (i: number, patch: Partial<OrderLineInput>) => void;
  onRemove: (i: number) => void;
}

/** One order line, as a card that becomes a row of boxes on a wide screen. Kept outside OrderForm: a component made inside another resets itself on every render. */
function LineRow({ i, l, items, editable, canRemove, accepted, onChange, onRemove }: LineRowProps) {
  const amt = lineAmounts({ quantity: l.quantity || "0", rate: l.rate || "0", taxPct: l.taxPct || "0" });
  return (
    <li className="rounded-xl border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">
          Line {i + 1}
          {accepted && Number(accepted) > 0 ? ` · ${Number(accepted)} received` : ""}
        </span>
        {editable && canRemove ? (
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => onRemove(i)}>
            <Trash2 aria-hidden /> Remove
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-12">
        {editable ? (
          <div className="md:col-span-12">
            <ItemPicker
              items={items}
              value={l.itemId ?? ""}
              label={`Item for line ${i + 1}`}
              onChange={(id) => {
                const it = items.find((x) => x.id === id);
                if (it) onChange(i, { itemId: it.id, description: it.name, unit: it.unit });
              }}
            />
            <p className="mt-1 text-sm text-muted-foreground">Choose an item from the list, or leave this and type the item below.</p>
          </div>
        ) : null}
        <Labelled label="Item" className="md:col-span-6">
          <input className={fieldCls} value={l.description} maxLength={300} disabled={!editable} onChange={(e) => onChange(i, { description: e.target.value })} />
        </Labelled>
        <Labelled label="Quantity" className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.quantity} maxLength={14} disabled={!editable} onChange={(e) => onChange(i, { quantity: e.target.value })} />
        </Labelled>
        <Labelled label="Unit" className="md:col-span-3">
          <input className={fieldCls} value={l.unit} maxLength={30} disabled={!editable} onChange={(e) => onChange(i, { unit: e.target.value })} />
        </Labelled>
        <Labelled label="Rate (Rs, before tax)" className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.rate} maxLength={20} disabled={!editable} onChange={(e) => onChange(i, { rate: e.target.value })} />
        </Labelled>
        <Labelled label="Tax (%)" className="md:col-span-3">
          <input className={fieldCls} inputMode="decimal" value={l.taxPct} maxLength={6} disabled={!editable} onChange={(e) => onChange(i, { taxPct: e.target.value })} />
        </Labelled>
        <Labelled label="Delivery date" className="md:col-span-3">
          <input className={fieldCls} type="date" value={l.deliveryDate} disabled={!editable} onChange={(e) => onChange(i, { deliveryDate: e.target.value })} />
        </Labelled>
        <p className="self-end pb-2 text-base md:col-span-3">
          Amount with tax: <strong>{rs(amt.totalPaise)}</strong>
        </p>
      </div>
      {editable && l.itemId ? (
        <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => onChange(i, { itemId: null })}>
          <X aria-hidden /> Not from the item list
        </Button>
      ) : null}
    </li>
  );
}

const snapshotOf = (data: OrderPageView, v: OrderInput): OrderSnapshot => ({
  vendorId: v.vendorId,
  deliveryDate: v.deliveryDate || null,
  paymentTerms: v.paymentTerms,
  deliveryTerms: v.deliveryTerms,
  notes: v.notes,
  totalPaise: orderTotals(v.lines.map((l) => ({ quantity: l.quantity || "0", rate: l.rate || "0", taxPct: l.taxPct || "0" }))).totalPaise,
  lines: v.lines.map((l, i) => ({ id: l.id, lineNo: i + 1, itemId: l.itemId, description: l.description, quantity: l.quantity || "0", unit: l.unit, rate: l.rate || "0", taxPct: l.taxPct || "0", deliveryDate: l.deliveryDate || null })),
});

export function OrderForm({ data }: { data: OrderPageView }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [v, setV] = useState<OrderInput>(data.values);
  const [amend, setAmend] = useState(false);
  const [mailOpen, setMailOpen] = useState(false);
  const [mail, setMail] = useState(data.defaultMail);
  const isNew = data.id === "new";
  const editable = data.can.edit || amend;
  const set = (k: keyof OrderInput, val: string) => setV((x) => ({ ...x, [k]: val }));
  const setLine = (i: number, patch: Partial<OrderLineInput>) => setV((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => setV((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }));
  const totals = orderTotals(v.lines.map((l) => ({ quantity: l.quantity || "0", rate: l.rate || "0", taxPct: l.taxPct || "0" })));
  const accepted = new Map(data.lines.map((l) => [l.id, l.acceptedQty]));
  const pcsLabel = data.pcs ? `PCS ${data.pcs.pcsNo}${isPcsStatus(data.pcs.status) ? ` (${PCS_STATUS_LABEL[data.pcs.status].toLowerCase()})` : ""}` : null;
  const currentSnapshot: OrderSnapshot = {
    vendorId: data.values.vendorId, deliveryDate: data.values.deliveryDate || null, paymentTerms: data.values.paymentTerms, deliveryTerms: data.values.deliveryTerms, notes: data.values.notes, totalPaise: data.totals.totalPaise,
    lines: data.lines.map((l) => ({ id: l.id, lineNo: l.lineNo, itemId: l.itemId, description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate, taxPct: l.taxPct, deliveryDate: l.deliveryDate })),
  };
  const pendingChanges = amend ? describeChanges(currentSnapshot, snapshotOf(data, v), rs) : [];

  function addLine() {
    if (v.lines.length >= LIMIT.lines) {
      toast.error(`An order can have up to ${LIMIT.lines} lines.`);
      return;
    }
    setV((x) => ({ ...x, lines: [...x.lines, emptyOrderLine()] }));
  }

  /** Saves the order (making it first when it is new). Gives back the id. */
  async function persist(): Promise<ActionResult<{ id: string }>> {
    if (isNew) {
      const made = await createOrderAction(data.request?.id ?? "", v);
      return made.ok ? { ok: true, data: { id: made.data.id } } : made;
    }
    const saved = await saveOrderAction(data.id, v);
    return saved.ok ? { ok: true, data: { id: saved.data.id } } : saved;
  }

  function save() {
    run(persist, "Saved.", (r) => {
      if (isNew) router.replace(`/purchase/orders/${r.id}`);
    });
  }

  async function saveAndAsk() {
    const reason = await askReason({ title: "Send this order for approval?", description: "Say why this order is needed. The approvers see it. Your changes on this page are saved first.", confirmLabel: "Send for approval" });
    if (!reason) return;
    run(async (): Promise<ActionResult<{ requestId: string }>> => {
      const saved = await persist();
      if (!saved.ok) return saved;
      const asked = await askOrderAction(saved.data.id, reason);
      // Saved but not sent: go to the saved order, so a second try does not make a second order.
      if (isNew) router.replace(`/purchase/orders/${saved.data.id}`);
      return asked;
    }, "Sent for approval.");
  }

  async function cancel() {
    const reason = await askReason({ title: "Cancel this order?", description: "The order is kept, marked Cancelled. Please say why.", confirmLabel: "Cancel the order" });
    if (!reason) return;
    run(() => cancelOrderAction(data.id, reason), "The order is cancelled.");
  }

  async function close() {
    const reason = await askReason({ title: "Close this order?", description: "Use this when the rest of the goods will not come. The order is kept, marked Closed. Please say why.", confirmLabel: "Close the order" });
    if (!reason) return;
    run(() => closeOrderAction(data.id, reason), "The order is closed.");
  }

  async function sendChange() {
    if (!pendingChanges.length) {
      toast.error("Nothing was changed. Change something first.");
      return;
    }
    const reason = await askReason({ title: "Ask for this change?", description: "Say why the order must change. Accounts, then the AGM, approve it. The order stays as it is until then, and the old version is kept.", confirmLabel: "Ask for the change" });
    if (!reason) return;
    run(() => askAmendmentAction(data.id, v, reason), "The change was sent for approval.", () => setAmend(false));
  }

  return (
    <>
      {reasonDialog}
      <PageHeader
        title={isNew ? "New purchase order" : `${data.poNo}${data.version > 1 ? ` (version ${data.version})` : ""}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {isNew ? null : <OrderStateTag status={data.status} />}
            {data.vendor ? <span className="wrap-anywhere">To {data.vendor.name}</span> : null}
            {data.request ? (
              <Link href={`/purchase/requests/${data.request.id}`} className="text-primary underline-offset-2 hover:underline">
                {data.request.requestNo}
              </Link>
            ) : null}
            {data.pcs && data.request ? (
              <Link href={`/purchase/quotations/${data.request.id}`} className="text-primary underline-offset-2 hover:underline">
                {pcsLabel}
              </Link>
            ) : null}
          </span>
        }
        actions={
          isNew ? null : (
            <span className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <a href={`/purchase/orders/${data.id}/pdf`} target="_blank" rel="noopener">
                  <ExternalLink aria-hidden /> Open PDF
                </a>
              </Button>
              <Button asChild variant="outline">
                <a href={`/purchase/orders/${data.id}/pdf?download=1`}>
                  <Download aria-hidden /> Download
                </a>
              </Button>
              <HistoryButton kind="pur_order" id={data.id} name={data.poNo ?? undefined} />
            </span>
          )
        }
      />

      {isNew && data.request ? (
        <p className={`${NOTE} mb-4 bg-secondary/50`}>
          Made from {data.request.requestNo}: {data.request.title} ({data.request.deptName}, estimated {data.request.estimatedPaise ? rs(data.request.estimatedPaise) : "no amount"}). The lines come from the request: write the rates and the tax.
        </p>
      ) : null}
      {data.notices.map((n) => (
        <p key={n} className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          {n}
        </p>
      ))}
      {data.waiting ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          Waiting for approval. {data.waiting.line}. It cannot be changed while it waits. To change it, withdraw it first (My approvals).
        </p>
      ) : null}
      {data.status === "REJECTED" ? (
        <p className={`${NOTE} mb-4 border-red-300 bg-red-50 text-red-950`}>
          This order was not approved{data.answer ? ` by ${data.answer.by} on ${stamp(data.answer.at)}` : ""}.{data.answer?.reason ? ` Reason: ${data.answer.reason}.` : ""} Change it and send it again, or cancel it.
        </p>
      ) : null}
      {data.status === "APPROVED" ? (
        <p className={`${NOTE} mb-4 border-emerald-300 bg-emerald-50 text-emerald-950`}>
          Approved{data.approvedAt ? ` on ${formatDate(data.approvedAt)}` : ""}. It can be sent to the vendor. To change it now, ask for an amendment: the old version is kept.
        </p>
      ) : null}
      {data.status === "CLOSED" || data.status === "CANCELLED" ? (
        <p className={`${NOTE} mb-4 bg-secondary/50`}>
          {data.status === "CLOSED" ? "Closed" : "Cancelled"}
          {data.closedAt ? ` on ${formatDate(data.closedAt)}` : ""}
          {data.closedReason ? `: ${data.closedReason}` : ""}. It is kept with its history.
        </p>
      ) : null}
      {data.can.amendNote ? <p className={`${NOTE} mb-4 bg-secondary/50`}>{data.can.amendNote}</p> : null}
      {amend ? <p className={`${NOTE} mb-4 border-sky-300 bg-sky-50 text-sky-950`}>You are asking for a change. Edit what must change, then send it for approval. The order stays as it is until the change is approved. The vendor cannot be changed: make a new order for another vendor.</p> : null}

      <div className="flex flex-col gap-5">
        <Panel title="Vendor and terms">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Vendor" hint="Only approved, active vendors can be sent an order." className="sm:col-span-2">
              <select className={selectCls} value={v.vendorId} disabled={!editable || amend} onChange={(e) => set("vendorId", e.target.value)}>
                <option value="">Choose the vendor</option>
                {data.vendors.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Labelled>
            <Labelled label="Delivery date" hint="Lines without their own date follow this one.">
              <input className={fieldCls} type="date" value={v.deliveryDate} disabled={!editable} onChange={(e) => set("deliveryDate", e.target.value)} />
            </Labelled>
            <Labelled label="Payment terms">
              <input className={fieldCls} value={v.paymentTerms} maxLength={LIMIT.line} disabled={!editable} onChange={(e) => set("paymentTerms", e.target.value)} />
            </Labelled>
            <Labelled label="Delivery terms" className="sm:col-span-2">
              <textarea className={textareaCls} rows={2} maxLength={LIMIT.line} value={v.deliveryTerms} disabled={!editable} onChange={(e) => set("deliveryTerms", e.target.value)} />
            </Labelled>
            <Labelled label="Notes" className="sm:col-span-2">
              <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={v.notes} disabled={!editable} onChange={(e) => set("notes", e.target.value)} />
            </Labelled>
          </div>
        </Panel>

        <Panel title="Lines">
          <ul className="flex flex-col gap-4">
            {v.lines.map((l, i) => (
              <LineRow key={l.id ?? `new-${i}`} i={i} l={l} items={data.items} editable={editable} canRemove={v.lines.length > 1 && !(l.id && Number(accepted.get(l.id) ?? 0) > 0)} accepted={l.id ? (accepted.get(l.id) ?? null) : null} onChange={setLine} onRemove={removeLine} />
            ))}
          </ul>
          {editable ? (
            <Button type="button" variant="outline" className="mt-4" onClick={addLine}>
              <Plus aria-hidden /> Add a line
            </Button>
          ) : null}
          <dl className="mt-4 ml-auto flex max-w-xs flex-col gap-1 text-base">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd>{rs(totals.netPaise)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Tax</dt>
              <dd>{rs(totals.taxPaise)}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t pt-1 font-semibold">
              <dt>Total</dt>
              <dd>{rs(totals.totalPaise)}</dd>
            </div>
          </dl>
        </Panel>

        {amend && pendingChanges.length ? (
          <Panel title="What this change does">
            <ul className="list-disc pl-5 text-base">
              {pendingChanges.map((c) => (
                <li key={c} className="wrap-anywhere">
                  {c}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {data.amendments.length ? (
          <Panel title="Changes asked for this order">
            <ul className="flex flex-col divide-y">
              {data.amendments.map((a) => (
                <li key={a.id} className="py-3 text-sm first:pt-0 last:pb-0">
                  <p>
                    <Tag tone={a.status === "APPROVED" ? "ok" : a.status === "REJECTED" ? "late" : a.status === "ASKED" ? "soon" : "cancelled"}>{a.status === "ASKED" ? "Waiting for approval" : a.status === "APPROVED" ? "Approved" : a.status === "REJECTED" ? "Rejected" : "Withdrawn"}</Tag>{" "}
                    asked by {a.askedByName || "-"} on {formatDate(a.createdAt)}. Reason: {a.reason}
                  </p>
                  {a.changes.length ? (
                    <ul className="mt-1 list-disc pl-5">
                      {a.changes.map((c) => (
                        <li key={c} className="wrap-anywhere">
                          {c}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {a.waitingLine ? <p className="mt-1 text-muted-foreground">{a.waitingLine}. To withdraw it, use My approvals.</p> : null}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {data.versions.length ? (
          <Panel title="Earlier versions">
            <ul className="flex flex-col gap-2">
              {data.versions.map((ver) => (
                <li key={ver.version} className="rounded-xl border px-3 py-2 text-sm">
                  <details>
                    <summary className="cursor-pointer font-medium">
                      Version {ver.version}, until {formatDate(ver.createdAt)} ({rs(ver.snapshot.totalPaise)})
                    </summary>
                    <p className="mt-2 text-muted-foreground">
                      Changed by {ver.changedByName || "-"}. Reason: {ver.reason}
                    </p>
                    <ul className="mt-2 list-disc pl-5">
                      {ver.snapshot.lines.map((l) => (
                        <li key={l.lineNo} className="wrap-anywhere">
                          {l.description}: {Number(l.quantity)} {l.unit} at {Number(l.rate)} + {Number(l.taxPct)}% tax{l.deliveryDate ? `, delivery ${formatDate(l.deliveryDate)}` : ""}
                        </li>
                      ))}
                    </ul>
                    {ver.snapshot.paymentTerms ? <p className="mt-1">Payment terms: {ver.snapshot.paymentTerms}</p> : null}
                    {ver.snapshot.deliveryTerms ? <p>Delivery terms: {ver.snapshot.deliveryTerms}</p> : null}
                  </details>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {data.can.email || data.outbox.length ? (
          <Panel
            title="Email to the vendor"
            action={
              data.can.email ? (
                <Button type="button" variant="outline" onClick={() => setMailOpen(true)}>
                  <Mail aria-hidden /> Email the order
                </Button>
              ) : null
            }
          >
            <p className="mb-3 text-sm text-muted-foreground">{data.mailConnected ? "Email is connected, but sending from here is not built yet: the email waits in the outbox. Download the PDF and send it yourself." : "Email is not connected yet, so the email waits here. You can read it and download the PDF to send it yourself."}</p>
            {data.outbox.length ? (
              <ul className="flex flex-col divide-y">
                {data.outbox.map((o) => (
                  <li key={o.id} className="py-2 text-sm">
                    <span className="font-medium wrap-anywhere">{o.subject}</span> to {o.toEmail} · {formatDate(o.createdAt)}{" "}
                    <Tag tone={o.status === "SENT" ? "ok" : o.status === "FAILED" ? "special" : "soon"}>{o.status === "WAITING" ? "Waiting (not connected)" : o.status === "SENT" ? "Sent" : "Failed"}</Tag>
                    <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-muted/50 p-2 text-xs wrap-anywhere whitespace-pre-wrap">{o.body}</pre>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing is waiting.</p>
            )}
          </Panel>
        ) : null}
      </div>

      {data.can.edit || data.can.close || data.can.amend || amend ? (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
          {data.can.edit && !amend ? (
            <>
              <Button type="button" disabled={pending} onClick={save}>
                Save
              </Button>
              {isNew || data.can.ask ? (
                <Button type="button" variant="outline" disabled={pending} onClick={saveAndAsk}>
                  Save and send for approval
                </Button>
              ) : null}
              {!isNew && data.can.cancel ? (
                <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
                  Cancel the order
                </Button>
              ) : null}
            </>
          ) : null}
          {amend ? (
            <>
              <Button type="button" disabled={pending} onClick={sendChange}>
                Send the change for approval
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setAmend(false);
                  setV(data.values);
                }}
              >
                Stop changing
              </Button>
            </>
          ) : (
            <>
              {data.can.amend ? (
                <Button type="button" variant="outline" onClick={() => setAmend(true)}>
                  Ask for a change
                </Button>
              ) : null}
              {data.can.close ? (
                <Button type="button" variant="ghost" disabled={pending} onClick={close}>
                  Close the order
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <FormDialog open={mailOpen} onOpenChange={setMailOpen} title="Email the order to the vendor" description="It waits in the outbox until email is connected. The PDF is attached when it goes out." pending={pending} submitLabel="Put in the outbox" onSubmit={() => run(() => queueOrderEmailAction(data.id, mail), "It is in the outbox.", () => setMailOpen(false))}>
        <Labelled label="To">
          <input className={fieldCls} type="email" value={mail.toEmail} maxLength={200} onChange={(e) => setMail({ ...mail, toEmail: e.target.value })} />
        </Labelled>
        <Labelled label="Subject">
          <input className={fieldCls} value={mail.subject} maxLength={200} onChange={(e) => setMail({ ...mail, subject: e.target.value })} />
        </Labelled>
        <Labelled label="Message">
          <textarea className={textareaCls} rows={6} maxLength={2000} value={mail.body} onChange={(e) => setMail({ ...mail, body: e.target.value })} />
        </Labelled>
      </FormDialog>
    </>
  );
}
