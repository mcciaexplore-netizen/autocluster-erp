"use client";

import { Download, ExternalLink, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { fieldCls, FormDialog, stamp, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { addPurchaseNegotiationAction, askPcsAction, keepApprovedPcsAction, reopenPcsAction, removeQuoteAction, saveQuoteAction, savePcsAction } from "@/lib/actions/purchase-quotes";
import type { ActionResult } from "@/lib/actions/run-action";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { beforeGst, emptyPcsInput, emptyQuoteInput, landedCost, lowestIds, MARGIN_FORMULA, marginOf, otherCommercial, PCS_STATUS_LABEL, isPcsStatus, type PcsInput, type QuoteInput } from "@/lib/purchase/pcs";
import { chargeWithMargin, marginLabel } from "@/lib/purchase/margin";
import { negotiationResult } from "@/lib/purchase/negotiation";
import { paiseToRupees, rupeesToPaise } from "@/lib/quotes/lines";
import { LIMIT } from "@/lib/purchase/limits";
import { VENDOR_STATE_LABEL } from "@/lib/purchase/vendors";
import type { PcsPageView, QuoteView } from "@/lib/purchase/views";
import { RequestStateTag, UrgencyTag } from "./chrome";

const NOTE = "rounded-xl border px-4 py-3 text-base";
const rs = (p: number) => formatINR(p);
const dash = (v: number | string | null, unit: string) => (v == null || v === "" ? "-" : `${v} ${unit}`);
/** A quotation's money as the box shows it. */
const asText = (p: number) => (p ? String(p / 100) : "");

const orderable = (q: QuoteView) => q.vendorState === "APPROVED" && q.vendorActive;

// ---- A quotation (add or change) -------------------------------------------------------------------------------------------------------------

function QuoteDialog({ requestId, vendors, quote, open, onOpenChange, uploadEnv }: { requestId: string; vendors: PcsPageView["vendors"]; quote: QuoteView | null; open: boolean; onOpenChange: (o: boolean) => void; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [v, setV] = useState<QuoteInput>(() =>
    quote
      ? { vendorId: quote.vendorId, base: asText(quote.basePaise), paymentDays: quote.paymentDays == null ? "" : String(quote.paymentDays), warrantyMonths: quote.warrantyMonths == null ? "" : String(quote.warrantyMonths), freight: asText(quote.freightPaise), tax: asText(quote.taxPaise), packing: asText(quote.packingPaise), leadWeeks: quote.leadWeeks ?? "", remark: quote.remark, fileId: quote.file?.id ?? null }
      : emptyQuoteInput(),
  );
  const [file, setFile] = useState<{ id: string; name: string } | null>(quote?.file ?? null);
  const set = (k: keyof QuoteInput, val: string) => setV((x) => ({ ...x, [k]: val }));
  const preview = (rupeesToPaise(v.base) ?? 0) + (rupeesToPaise(v.freight) ?? 0) + (rupeesToPaise(v.tax) ?? 0) + (rupeesToPaise(v.packing) ?? 0);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={quote ? "Change the quotation" : "Record a quotation"}
      description="What the vendor quoted for the whole request. Suppliers are compared without GST: the base price plus freight and packing."
      pending={pending}
      wide
      onSubmit={() => run(() => saveQuoteAction(requestId, quote?.id ?? null, { ...v, fileId: file?.id ?? null }), "Saved.", () => onOpenChange(false))}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Vendor" className="sm:col-span-2">
          <select className={selectCls} value={v.vendorId} onChange={(e) => set("vendorId", e.target.value)}>
            <option value="">Choose the vendor</option>
            {vendors.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.state === "APPROVED" ? "" : ` (${VENDOR_STATE_LABEL[x.state]})`}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="Base price (Rs)">
          <input className={fieldCls} inputMode="decimal" value={v.base} maxLength={20} onChange={(e) => set("base", e.target.value)} />
        </Labelled>
        <Labelled label="Payment terms (days)">
          <input className={fieldCls} inputMode="numeric" value={v.paymentDays} maxLength={3} onChange={(e) => set("paymentDays", e.target.value)} />
        </Labelled>
        <Labelled label="Freight (Rs)">
          <input className={fieldCls} inputMode="decimal" value={v.freight} maxLength={20} onChange={(e) => set("freight", e.target.value)} />
        </Labelled>
        <Labelled label="GST (Rs)">
          <input className={fieldCls} inputMode="decimal" value={v.tax} maxLength={20} onChange={(e) => set("tax", e.target.value)} />
        </Labelled>
        <Labelled label="Packing (Rs)">
          <input className={fieldCls} inputMode="decimal" value={v.packing} maxLength={20} onChange={(e) => set("packing", e.target.value)} />
        </Labelled>
        <Labelled label="Warranty (months)">
          <input className={fieldCls} inputMode="numeric" value={v.warrantyMonths} maxLength={3} onChange={(e) => set("warrantyMonths", e.target.value)} />
        </Labelled>
        <Labelled label="Lead time (weeks)">
          <input className={fieldCls} inputMode="decimal" value={v.leadWeeks} maxLength={6} onChange={(e) => set("leadWeeks", e.target.value)} />
        </Labelled>
        <p className="self-end pb-2 text-base">
          Landed cost: <strong>{rs(preview)}</strong>
        </p>
        <Labelled label="Remark" className="sm:col-span-2">
          <textarea className={textareaCls} rows={2} maxLength={LIMIT.line} value={v.remark} onChange={(e) => set("remark", e.target.value)} />
        </Labelled>
        <div className="flex min-w-0 flex-col gap-1.5 text-base font-medium sm:col-span-2">
          <span>The vendor&apos;s quotation (file)</span>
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
  );
}

// ---- The side-by-side comparison --------------------------------------------------------------------------------------------------------------

interface CompareProps {
  quotes: QuoteView[];
  chosenId: string | null;
  lowest: string[];
  onChoose: (id: string) => void;
  canChoose: boolean;
  canEdit: boolean;
  onEdit: (q: QuoteView) => void;
  onRemove: (q: QuoteView) => void;
}

function VendorHead({ q, group, chosenId, lowest, onChoose, canChoose }: { q: QuoteView; /** The desktop table and the phone cards are both on the page: each needs its own radio group. */ group: string; chosenId: string | null; lowest: string[]; onChoose: (id: string) => void; canChoose: boolean }) {
  const ok = orderable(q);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-semibold wrap-anywhere">{q.vendorName}</p>
      <span className="flex flex-wrap gap-1.5">
        {lowest.includes(q.id) ? <Tag tone="ok">Lowest price before GST</Tag> : null}
        {ok ? null : <Tag tone="soon">{q.vendorActive ? VENDOR_STATE_LABEL[q.vendorState] : "Inactive"}</Tag>}
      </span>
      {canChoose ? (
        <label className={`inline-flex items-center gap-2 text-sm ${ok ? "" : "opacity-60"}`}>
          <input type="radio" name={`chosen-quote-${group}`} className="size-5" checked={chosenId === q.id} disabled={!ok} onChange={() => onChoose(q.id)} />
          {ok ? "Choose this supplier" : "Cannot be chosen: not an approved vendor"}
        </label>
      ) : chosenId === q.id ? (
        <Tag tone="info">Chosen</Tag>
      ) : null}
    </div>
  );
}

function Actions({ q, onEdit, onRemove }: { q: QuoteView; onEdit: (q: QuoteView) => void; onRemove: (q: QuoteView) => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Button type="button" variant="outline" size="sm" onClick={() => onEdit(q)}>
        <Pencil aria-hidden /> Change
      </Button>
      <Button type="button" variant="ghost" size="sm" aria-label={`Remove the quotation from ${q.vendorName}`} onClick={() => onRemove(q)}>
        <Trash2 aria-hidden /> Remove
      </Button>
    </span>
  );
}

const FileLink = ({ q }: { q: QuoteView }) =>
  q.file ? (
    <a href={`/api/files/${q.file.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 text-primary underline-offset-4 hover:underline">
      <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{q.file.name}</span>
    </a>
  ) : (
    <span className="text-muted-foreground">-</span>
  );

function Compare({ quotes, chosenId, lowest, onChoose, canChoose, canEdit, onEdit, onRemove }: CompareProps) {
  const rows: { label: string; cell: (q: QuoteView) => React.ReactNode; strong?: boolean }[] = [
    { label: "Base price", cell: (q) => rs(q.basePaise) },
    { label: "Payment terms", cell: (q) => dash(q.paymentDays, "days") },
    { label: "Warranty", cell: (q) => dash(q.warrantyMonths, "months") },
    {
      label: "Other commercial (freight, GST, packing)",
      cell: (q) => (
        <>
          {rs(otherCommercial(q))}
          <span className="block text-xs text-muted-foreground">
            Freight {rs(q.freightPaise)}, GST {rs(q.taxPaise)}, packing {rs(q.packingPaise)}
          </span>
        </>
      ),
    },
    { label: "Price before GST", cell: (q) => rs(beforeGst(q)), strong: true },
    { label: "Vendor's GST (for reference only)", cell: (q) => rs(q.taxPaise) },
    { label: "Price with GST (for reference only)", cell: (q) => rs(landedCost(q)) },
    { label: "Lead time", cell: (q) => dash(q.leadWeeks, "weeks") },
    { label: "Remark", cell: (q) => q.remark || "-" },
    { label: "Quotation file", cell: (q) => <FileLink q={q} /> },
  ];
  return (
    <>
      <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
        <table className="w-full table-fixed text-left text-sm">
          <thead className="border-b bg-secondary/50">
            <tr>
              <th className="w-44 px-4 py-3 font-medium text-muted-foreground">Parameter</th>
              {quotes.map((q) => (
                <th key={q.id} className="px-4 py-3 align-top font-normal">
                  <VendorHead q={q} group="table" chosenId={chosenId} lowest={lowest} onChoose={onChoose} canChoose={canChoose} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={`border-b last:border-0 ${r.strong ? "bg-secondary/30 font-semibold" : ""}`}>
                <th scope="row" className="px-4 py-3 font-medium text-muted-foreground">
                  {r.label}
                </th>
                {quotes.map((q) => (
                  <td key={q.id} className={`px-4 py-3 align-top wrap-anywhere ${lowest.includes(q.id) && r.strong ? "text-emerald-800" : ""}`}>
                    {r.cell(q)}
                  </td>
                ))}
              </tr>
            ))}
            {canEdit ? (
              <tr>
                <th scope="row" className="px-4 py-3" />
                {quotes.map((q) => (
                  <td key={q.id} className="px-4 py-3">
                    <Actions q={q} onEdit={onEdit} onRemove={onRemove} />
                  </td>
                ))}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-3 md:hidden">
        {quotes.map((q) => (
          <li key={q.id} className={`rounded-2xl border bg-card p-4 ${chosenId === q.id ? "border-primary" : ""}`}>
            <VendorHead q={q} group="cards" chosenId={chosenId} lowest={lowest} onChoose={onChoose} canChoose={canChoose} />
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              {rows.map((r) => (
                <div key={r.label} className={`flex flex-col ${r.strong ? "font-semibold" : ""}`}>
                  <dt className="text-muted-foreground">{r.label}</dt>
                  <dd className="wrap-anywhere">{r.cell(q)}</dd>
                </div>
              ))}
            </dl>
            {canEdit ? (
              <div className="mt-3">
                <Actions q={q} onEdit={onEdit} onRemove={onRemove} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---- Negotiation (Pratik's answer 6 for Module 9) ---------------------------------------------------------------------------------------------

function NegotiationDialog({ quote, open, onOpenChange }: { quote: QuoteView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [offered, setOffered] = useState("");
  const [note, setNote] = useState("");
  const [apply, setApply] = useState(true);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Negotiating with ${quote.vendorName}`}
      description={`The quotation's base price is ${rs(quote.basePaise)} now. Write the price the vendor offers after this round of talks.`}
      pending={pending}
      onSubmit={() => run(() => addPurchaseNegotiationAction(quote.id, { offered, note, applyToQuote: apply }), "Recorded.", () => onOpenChange(false))}
    >
      <Labelled label="Price now offered (Rs, before tax, freight and packing)">
        <input className={fieldCls} inputMode="decimal" maxLength={20} value={offered} onChange={(e) => setOffered(e.target.value)} />
      </Labelled>
      <Labelled label="Note" hint="Who you spoke to, what was agreed, what the vendor asked for in return.">
        <textarea className={textareaCls} rows={3} maxLength={LIMIT.line} value={note} onChange={(e) => setNote(e.target.value)} />
      </Labelled>
      <label className="flex items-start gap-2 text-base">
        <input type="checkbox" className="mt-1 size-4" checked={apply} onChange={(e) => setApply(e.target.checked)} />
        <span>Use this price as the quotation&apos;s base price, so the PCS compares what was agreed.</span>
      </label>
    </FormDialog>
  );
}

function NegotiationPanel({ quotes, canAdd, onAdd }: { quotes: QuoteView[]; canAdd: boolean; onAdd: (q: QuoteView) => void }) {
  return (
    <Panel title="Negotiation">
      <p className="mb-3 text-sm text-muted-foreground">Each round of talks with a vendor: the price they offered and a note. {canAdd ? "Record a round after each talk." : ""}</p>
      <ul className="flex flex-col gap-4">
        {quotes.map((q) => {
          const res = negotiationResult(q.rounds);
          return (
            <li key={q.id} className="rounded-xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="wrap-anywhere">{q.vendorName}</strong>
                {canAdd ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => onAdd(q)}>
                    <Plus aria-hidden /> Record a round
                  </Button>
                ) : null}
              </div>
              {q.rounds.length ? (
                <>
                  <ol className="mt-2 flex flex-col gap-1.5 text-sm">
                    {q.rounds.map((r) => (
                      <li key={r.roundNo}>
                        <span className="font-medium">Round {r.roundNo}:</span> {rs(r.wasPaise)} to {rs(r.offeredPaise)} · {r.byName || "-"}, {formatDate(r.at)}
                        {r.note ? <span className="block text-muted-foreground wrap-anywhere">{r.note}</span> : null}
                      </li>
                    ))}
                  </ol>
                  {res ? (
                    <p className="mt-2 text-sm">
                      {res.savedPaise > 0 ? `Negotiated down from ${rs(res.firstPaise)} to ${rs(res.latestPaise)}: ${rs(res.savedPaise)} (${res.savedPct}) less.` : res.savedPaise < 0 ? `The latest offer, ${rs(res.latestPaise)}, is ${rs(-res.savedPaise)} more than the first quotation.` : "The price did not change."}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Not negotiated yet.</p>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

// ---- The page -----------------------------------------------------------------------------------------------------------------------------

export function PcsWorkspace({ data, uploadEnv }: { data: PcsPageView; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [p, setP] = useState<PcsInput>(data.pcs?.values ?? emptyPcsInput());
  const [dialog, setDialog] = useState<{ quote: QuoteView | null } | null>(null);
  const [talk, setTalk] = useState<QuoteView | null>(null);
  const set = (k: keyof PcsInput, val: string) => setP((x) => ({ ...x, [k]: val }));
  const quotes = data.quotes;
  const lowest = lowestIds(quotes);
  // A chosen quotation that was removed meanwhile counts as not chosen.
  const chosen = quotes.find((q) => q.id === p.chosenQuoteId) ?? null;
  const chosenId = chosen?.id ?? null;
  const fewer = quotes.length < data.minSuppliers;
  const notLowest = !!chosen && !lowest.includes(chosen.id);
  const edit = data.can.edit;
  const margin = marginOf(rupeesToPaise(p.projectCost), rupeesToPaise(p.vendorCost));
  // ACDRI's charge from the vendor's cost at this department's margin (Settings > Purchase).
  const vendorPaise = rupeesToPaise(p.vendorCost);
  const suggested = data.marginPct != null && vendorPaise ? chargeWithMargin(vendorPaise, data.marginPct) : null;
  const status = data.pcs?.status ?? "";
  const r = data.request;
  const blocked = !data.pcs && !!data.numberNotice;
  const input = (): PcsInput => ({ ...p, chosenQuoteId: chosenId, fewerReason: fewer ? p.fewerReason : "", notLowestReason: notLowest ? p.notLowestReason : "" });

  async function remove(q: QuoteView) {
    const reason = await askReason({ title: `Remove the quotation from ${q.vendorName}?`, description: "Please say why. It is kept in the history.", confirmLabel: "Remove" });
    if (!reason) return;
    run(() => removeQuoteAction(q.id, reason), "Removed.");
  }

  function save() {
    run(() => savePcsAction(r.id, input()), "Saved.");
  }

  async function saveAndAsk() {
    const reason = await askReason({ title: "Send this PCS for approval?", description: "Say why this supplier is chosen. The approvers see it. Your changes on this page are saved first.", confirmLabel: "Send for approval" });
    if (!reason) return;
    run(async (): Promise<ActionResult<{ requestId: string }>> => {
      const saved = await savePcsAction(r.id, input());
      if (!saved.ok) return saved;
      const asked = await askPcsAction(r.id, reason);
      if (!asked.ok) router.refresh();
      return asked;
    }, "Sent for approval.");
  }

  async function negotiateAgain() {
    const reason = await askReason({ title: "Negotiate with the vendor again?", description: "Say why. The approved PCS is kept as an earlier version. The new price needs approval again, and no order can be made until then.", confirmLabel: "Negotiate again" });
    if (!reason) return;
    run(() => reopenPcsAction(r.id, reason), "The PCS can be changed now.");
  }
  const again = data.versions.find((v) => v.open);

  return (
    <>
      {reasonDialog}
      <PageHeader
        title={`${r.requestNo}: quotations and PCS`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="wrap-anywhere">{r.title}</span>
            <RequestStateTag status={r.status} />
            <UrgencyTag urgency={r.urgency} />
            {data.pcs ? <Tag tone={status === "APPROVED" ? "ok" : status === "REJECTED" ? "late" : status === "ASKED" ? "soon" : "plain"}>{`PCS ${data.pcs.pcsNo}: ${isPcsStatus(status) ? PCS_STATUS_LABEL[status] : status}`}</Tag> : null}
          </span>
        }
        actions={
          data.pcs ? (
            <span className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <a href={`/purchase/pcs/${data.pcs.id}/pdf`} target="_blank" rel="noopener">
                  <ExternalLink aria-hidden /> Open PCS (PDF)
                </a>
              </Button>
              <Button asChild variant="outline">
                <a href={`/purchase/pcs/${data.pcs.id}/pdf?download=1`}>
                  <Download aria-hidden /> Download
                </a>
              </Button>
              <HistoryButton kind="pur_pcs" id={data.pcs.id} name={data.pcs.pcsNo} />
            </span>
          ) : null
        }
      />

      {blocked ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          {data.numberNotice}
        </p>
      ) : null}
      {data.waiting ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          The PCS is waiting for approval. {data.waiting.line}. It cannot be changed while it waits. To change it, withdraw it first (My approvals).
        </p>
      ) : null}
      {status === "REJECTED" ? (
        <p className={`${NOTE} mb-4 border-red-300 bg-red-50 text-red-950`}>
          The PCS was not approved{data.answer ? ` by ${data.answer.by} on ${stamp(data.answer.at)}` : ""}.{data.answer?.reason ? ` Reason: ${data.answer.reason}.` : ""} Change it and send it again.
        </p>
      ) : null}
      {status === "APPROVED" ? (
        <p className={`${NOTE} mb-4 border-emerald-300 bg-emerald-50 text-emerald-950`}>
          Approved{data.pcs?.decidedAt ? ` on ${formatDate(data.pcs.decidedAt)}` : ""}
          {chosen ? `. The chosen supplier is ${chosen.vendorName}` : ""}. A purchase order can now be made.
          {data.can.order && r.status === "APPROVED" ? (
            <Button asChild variant="outline" size="sm" className="mt-3 flex w-fit">
              <Link href={`/purchase/orders/new?request=${r.id}`}>
                <Plus aria-hidden /> Make an order
              </Link>
            </Button>
          ) : null}
        </p>
      ) : null}
      {data.can.reopen ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
          <p className="min-w-0 text-sm text-muted-foreground">Is the vendor&apos;s price changing? Open the PCS again: this approved version is kept.</p>
          <Button type="button" variant="outline" disabled={pending} onClick={negotiateAgain}>
            Negotiate again
          </Button>
        </div>
      ) : null}
      {again ? (
        <div className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          <p>
            The price is being negotiated again. The last approved price is {rs(again.vendorPaise)} from {again.vendorName}. Any change needs approval again; quotations to the customer keep the approved price until then.
          </p>
          {edit ? (
            <Button type="button" variant="outline" size="sm" className="mt-3" disabled={pending} onClick={() => run(() => keepApprovedPcsAction(r.id), "The approved price stays.")}>
              Nothing changed, keep the approved price
            </Button>
          ) : null}
        </div>
      ) : null}
      {r.status === "CONVERTED" ? <p className={`${NOTE} mb-4 bg-secondary/50`}>An order was made from this request, so its quotations and PCS are closed.</p> : null}
      {data.pcsAbovePaise != null ? (
        <p className="mb-4 text-sm text-muted-foreground">
          An order above {rs(data.pcsAbovePaise)} needs an approved PCS. This request is estimated at {r.estimatedPaise ? rs(r.estimatedPaise) : "an unknown amount"}.
        </p>
      ) : null}

      <div className="flex flex-col gap-5">
        {data.versions.length ? (
          <Panel title="Earlier approved versions">
            <ul className="divide-y rounded-lg border">
              {data.versions.map((v) => (
                <li key={v.versionNo} className="px-3 py-2.5">
                  <p className="font-medium wrap-anywhere">
                    Version {v.versionNo}: {rs(v.vendorPaise)} from {v.vendorName}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {v.approvedAt ? `Approved on ${formatDate(v.approvedAt)}. ` : ""}Opened again on {stamp(v.at)} by {v.byName}
                    {v.status === "KEPT" ? "; nothing changed, so the approved price stayed" : ""}.
                  </p>
                  <p className="text-sm wrap-anywhere">Reason: {v.reason}</p>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
        <Panel
          title="The request"
          action={
            <Button asChild variant="ghost" size="sm">
              <Link href={`/purchase/requests/${r.id}`}>Open the request</Link>
            </Button>
          }
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Department</dt>
              <dd>{r.deptName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Estimated amount</dt>
              <dd>{r.estimatedPaise ? rs(r.estimatedPaise) : "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Needed by</dt>
              <dd>{r.requiredBy ? formatDate(r.requiredBy) : "-"}</dd>
            </div>
            {r.linked ? (
              <div>
                <dt className="text-muted-foreground">Linked to</dt>
                <dd>
                  <Link href={r.linked.href} className="text-primary underline-offset-2 hover:underline">
                    {r.linked.label}
                  </Link>
                </dd>
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Why it is needed</dt>
              <dd className="wrap-anywhere whitespace-pre-line">{r.reason || "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Items ({r.lines.length})</dt>
              <dd>
                <ul className="list-disc pl-5">
                  {r.lines.map((l, i) => (
                    <li key={i} className="wrap-anywhere">
                      {l.description}: {l.quantity} {l.unit}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </Panel>

        <Panel
          title={`Vendor quotations (${quotes.length} of ${data.minSuppliers} wanted at least)`}
          action={
            edit && quotes.length < 3 ? (
              <Button type="button" onClick={() => setDialog({ quote: null })}>
                <Plus aria-hidden /> Record a quotation
              </Button>
            ) : null
          }
        >
          {quotes.length ? (
            <Compare quotes={quotes} chosenId={chosenId} lowest={lowest} canChoose={edit} canEdit={edit} onChoose={(id) => setP((x) => ({ ...x, chosenQuoteId: id }))} onEdit={(q) => setDialog({ quote: q })} onRemove={remove} />
          ) : (
            <p className="text-sm text-muted-foreground">{data.can.quote ? "No quotation recorded yet. Record what each vendor quoted, up to three." : "No quotation recorded yet."}</p>
          )}
          {quotes.length >= 3 && edit ? <p className="mt-3 text-sm text-muted-foreground">A PCS compares up to three suppliers. To add another, remove one first.</p> : null}
        </Panel>

        {data.contracts.length ? (
          <Panel title="Fixed-rate contracts in force">
            <p className="mb-2 text-sm text-muted-foreground">An order to one of these vendors needs no new quotation or PCS while its contract is in force.</p>
            <ul className="flex flex-col gap-1.5 text-sm">
              {data.contracts.map((c) => (
                <li key={c.id} className="wrap-anywhere">
                  <strong>{c.vendorName}</strong>: {c.title}, until {formatDate(c.validTo)}
                  {c.rate != null ? ` · ${rs(Math.round(Number(c.rate) * 100))} per ${c.unit || "unit"}` : ""}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {quotes.length ? <NegotiationPanel quotes={quotes} canAdd={edit} onAdd={(q) => setTalk(q)} /> : null}

        {data.can.quote && (quotes.length || data.pcs) ? (
          <Panel title="The statement">
            <div className="flex flex-col gap-4">
              <p className="text-base">
                Chosen supplier: <strong>{chosen ? chosen.vendorName : "not chosen yet"}</strong>
                {chosen ? ` (${rs(beforeGst(chosen))} before GST, ${rs(landedCost(chosen))} with GST)` : ""}
              </p>
              {fewer ? (
                <Labelled label={`Why fewer than ${data.minSuppliers} suppliers were compared`} hint={`Only ${quotes.length} quotation${quotes.length === 1 ? " is" : "s are"} recorded and the minimum is ${data.minSuppliers}. A written reason is needed.`}>
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.reason} disabled={!edit} value={p.fewerReason} onChange={(e) => set("fewerReason", e.target.value)} />
                </Labelled>
              ) : null}
              {notLowest ? (
                <Labelled label="Why this supplier is chosen although it is not the lowest price before GST" hint="A written reason is needed.">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.reason} disabled={!edit} value={p.notLowestReason} onChange={(e) => set("notLowestReason", e.target.value)} />
                </Labelled>
              ) : null}
              <div className="rounded-xl border p-4">
                <h3 className="mb-1 font-semibold">Outsourced work</h3>
                <p className="mb-3 text-sm text-muted-foreground">Fill this in only when the work is given to a vendor for a customer. Amounts are in rupees, plus GST.</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Labelled label="Customer name" className="sm:col-span-2">
                    <input className={fieldCls} maxLength={LIMIT.short} disabled={!edit} value={p.customerName} onChange={(e) => set("customerName", e.target.value)} />
                  </Labelled>
                  <Labelled label="Total project cost (Rs)">
                    <input className={fieldCls} inputMode="decimal" maxLength={20} disabled={!edit} value={p.projectCost} onChange={(e) => set("projectCost", e.target.value)} />
                  </Labelled>
                  <Labelled label="Vendor cost (Rs, without the vendor's GST)" hint={chosen ? `Left empty: the chosen quotation before GST, ${rs(beforeGst(chosen))}. Its GST of ${rs(chosen.taxPaise)} is for reference only.` : undefined}>
                    <input className={fieldCls} inputMode="decimal" maxLength={20} disabled={!edit} value={p.vendorCost} onChange={(e) => set("vendorCost", e.target.value)} />
                  </Labelled>
                  <Labelled label="ACDRI cost (Rs)">
                    <input className={fieldCls} inputMode="decimal" maxLength={20} disabled={!edit} value={p.acdriCost} onChange={(e) => set("acdriCost", e.target.value)} />
                  </Labelled>
                  <div className="self-end pb-2 text-base">
                    Margin: <strong>{margin ? `${margin.percent} (${rs(margin.paise)})` : "-"}</strong>
                  </div>
                </div>
                {data.marginPct != null ? (
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    <span>
                      {r.deptName} adds {marginLabel(data.marginPct)} to the vendor&apos;s cost.
                      {suggested != null ? ` ACDRI cost at that margin: ${rs(suggested)}.` : " Type the vendor cost to see ACDRI's cost at that margin."}
                    </span>
                    {suggested != null && edit ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => set("acdriCost", paiseToRupees(suggested))}>
                        Use {rs(suggested)}
                      </Button>
                    ) : null}
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">No margin is set for {r.deptName} (Settings &gt; Purchase), so ACDRI&apos;s cost is typed by hand.</p>
                )}
                <p className="mt-2 text-sm text-muted-foreground">{MARGIN_FORMULA}</p>
              </div>
              <Labelled label="Remark">
                <textarea className={textareaCls} rows={2} maxLength={LIMIT.line} disabled={!edit} value={p.remark} onChange={(e) => set("remark", e.target.value)} />
              </Labelled>
              {data.pcs ? <p className="text-sm text-muted-foreground">Started by {data.pcs.createdByName || "-"}.</p> : null}
            </div>
          </Panel>
        ) : null}
        {data.can.askNote ? <p className={`${NOTE} bg-secondary/50`}>{data.can.askNote}</p> : null}
      </div>

      {edit && (quotes.length || data.pcs) ? (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
          <Button type="button" disabled={pending || blocked} onClick={save}>
            Save
          </Button>
          {!data.pcs || data.can.ask ? (
            <Button type="button" variant="outline" disabled={pending || blocked} onClick={saveAndAsk}>
              Save and send for approval
            </Button>
          ) : null}
        </div>
      ) : null}

      {talk ? <NegotiationDialog key={talk.id} quote={talk} open onOpenChange={(o) => (o ? null : setTalk(null))} /> : null}
      {dialog ? <QuoteDialog key={dialog.quote?.id ?? "new"} requestId={r.id} vendors={data.vendors} quote={dialog.quote} open onOpenChange={(o) => (o ? null : setDialog(null))} uploadEnv={uploadEnv} /> : null}
    </>
  );
}
