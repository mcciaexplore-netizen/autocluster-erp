"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addOrderToInvoiceDraftAction, askCancelInvoiceAction, cancelProformaAction, discardInvoiceAction, discardNoteAction, raiseInvoiceAction, raiseNoteAction, saveEinvoiceAction, saveNarrationAction, saveInvoiceAction, saveNoteAction, startReplacementAction, startTaxFromProformaAction } from "@/lib/actions/invoicing";
import { formatDate } from "@/lib/format";
import { REASON_MAX } from "@/lib/reason";
import { INDIAN_STATES } from "@/lib/india";
import type { InvoicePageData } from "@/lib/invoicing-docs-data";
import { DOC_LIMIT, type RawLine } from "@/lib/invoicing/docs";
import { typedNumber } from "@/lib/quotes/strict-number";
import { dateToIst, EINVOICE_NOT_ENTERED, TRANSPORT_MODES, UNREGISTERED_BUYER } from "@/lib/invoicing/einvoice";
import { previewDocument } from "@/lib/invoicing/preview";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { Fact, KIND_TAG, LinesEditor, Notice, PartyBlock, PartyFields, PhoneLines, StatusTag, TotalsBox, rs } from "./doc-parts";
import { EmailPanel, NotesPanel, PaymentsPanel } from "./invoice-money-panels";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

/**
 * A tax invoice, a proforma invoice, or a credit or debit note: a draft is typed and raised here; a raised one is shown locked, with the
 * e-invoice details Accounts types in, the payments received, the notes made on it and the email to the customer.
 */
export function InvoiceView({ data }: { data: InvoicePageData }) {
  const { d, can, rounding, wordsOnly } = data;
  const doc = d.doc;
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [docDate, setDocDate] = useState(doc.docDate);
  const [creditDays, setCreditDays] = useState(String(doc.creditDays));
  const [billTo, setBillTo] = useState<InvoiceParty>(doc.billTo);
  const [shipTo, setShipTo] = useState<InvoiceParty>(doc.shipTo);
  const [sameShip, setSameShip] = useState(JSON.stringify(doc.billTo) === JSON.stringify(doc.shipTo));
  const [place, setPlace] = useState(doc.placeOfSupplyCode);
  const [texts, setTexts] = useState({ kindAttention: doc.kindAttention, paymentTerms: doc.paymentTerms, deliveryTerms: doc.deliveryTerms, notes: doc.notes, buyerRef: doc.buyerRef, internalRef: doc.internalRef });
  const [buyerRefDate, setBuyerRefDate] = useState(doc.buyerRefDate ?? "");
  const [internalRefDate, setInternalRefDate] = useState(doc.internalRefDate ?? "");
  const [overrideReason, setOverrideReason] = useState("");
  const [placeReason, setPlaceReason] = useState("");
  const [lines, setLines] = useState<RawLine[]>(d.lines.map((l) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })));

  const editing = can.edit;
  const tax = doc.kind === "TAX";
  const note = doc.kind === "CREDIT" || doc.kind === "DEBIT";
  /** Tax invoices and notes are tax documents: they carry the e-invoice details; a proforma does not. */
  const taxLike = doc.kind !== "PROFORMA";
  const ship = sameShip ? billTo : shipTo;
  const preview = previewDocument(lines, data.homeStateCode, place, rounding, d.rest);
  const form = () => ({ docDate, billTo, shipTo: ship, placeOfSupplyCode: place, placeReason, texts, buyerRefDate: buyerRefDate || null, internalRefDate: internalRefDate || null, creditDays: typedNumber(creditDays), lines });
  const kindWord = KIND_TAG[doc.kind] ?? "Invoice";
  const heading = `${kindWord} ${doc.number ?? "(draft)"}`;
  const pdf = `/invoicing/invoices/${doc.id}/pdf`;

  return (
    <div className="flex flex-col gap-4">
      {reasonDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold wrap-anywhere">
            {heading} <StatusTag status={doc.status} />
            {doc.unregisteredBuyer ? <span className="rounded-full border border-neutral-300 bg-neutral-100 px-2.5 py-0.5 text-xs font-medium">{UNREGISTERED_BUYER}</span> : null}
          </h1>
          <p className="text-muted-foreground wrap-anywhere">
            {d.company}
            {d.salesOrder ? (
              <>
                {" "}
                · on{" "}
                <Link href={`/invoicing/sales-orders/${d.salesOrder.id}`} className={linkCls}>
                  sales order {d.salesOrder.number}
                </Link>
                {d.otherOrders.map((o) => (
                  <span key={o.id}>
                    {" and "}
                    <Link href={`/invoicing/sales-orders/${o.id}`} className={linkCls}>
                      {o.number}
                    </Link>
                  </span>
                ))}
              </>
            ) : null}
            {d.madeFrom ? (
              <>
                {" "}
                · made from proforma invoice{" "}
                <Link href={`/invoicing/invoices/${d.madeFrom.id}`} className={linkCls}>
                  {d.madeFrom.number}
                </Link>
              </>
            ) : null}
            {d.turnedInto ? (
              <>
                {" "}
                · turned into{" "}
                <Link href={`/invoicing/invoices/${d.turnedInto.id}`} className={linkCls}>
                  {d.turnedInto.number ?? "a draft tax invoice"}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button asChild variant="outline" size="sm">
            <a href={pdf} target="_blank" rel="noreferrer">
              <FileText aria-hidden /> Open PDF
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={`${pdf}?download=1`}>
              <Download aria-hidden /> Download
            </a>
          </Button>
          <HistoryButton kind="invoice_doc" id={doc.id} name={heading} />
        </div>
      </div>

      {editing && data.raiseNotice ? <Notice>{data.raiseNotice}</Notice> : null}
      {editing && data.institute ? <Notice tone="info">{data.institute}</Notice> : null}
      {d.cancelRequest ? (
        <Notice tone="info">
          A request to cancel this invoice is waiting for approval. Nothing has changed yet.{" "}
          <Link href={d.cancelRequest.link ?? "/approvals"} className={linkCls}>
            See the request
          </Link>
        </Notice>
      ) : null}
      {doc.status === "CANCELLED" ? (
        <Notice tone="info">
          This {kindWord.toLowerCase()} was cancelled{doc.cancelledAt ? ` on ${formatDate(doc.cancelledAt)}` : ""}. Reason: {doc.cancelReason}. Its number stays on record and is not used again.
          {d.replacedBy ? (
            <>
              {" "}
              It is replaced by{" "}
              <Link href={`/invoicing/invoices/${d.replacedBy.id}`} className={linkCls}>
                {d.replacedBy.number ?? "a draft"}
              </Link>
              .
            </>
          ) : null}
        </Notice>
      ) : null}
      {d.ref ? (
        <Notice tone="info">
          This {kindWord.toLowerCase()} is against tax invoice{" "}
          <Link href={`/invoicing/invoices/${d.ref.id}`} className={linkCls}>
            {d.ref.number}
          </Link>{" "}
          dated {formatDate(d.ref.docDate)}, which came to {rs(d.ref.grandTotal)}.
        </Notice>
      ) : null}
      {d.replaces ? (
        <Notice tone="info">
          This replaces{" "}
          <Link href={`/invoicing/invoices/${d.replaces.id}`} className={linkCls}>
            {d.replaces.number}
          </Link>
          , which was cancelled.
        </Notice>
      ) : null}

      {d.po ? (
        <p className="rounded-xl border bg-muted/30 p-3 text-sm">
          Purchase order {d.po.poNumber}: {rs(d.po.poAmount)} · invoiced so far {rs(d.po.invoiced)} · <span className="font-semibold">left on the PO {rs(d.po.balance)}</span>
        </p>
      ) : null}

      {editing ? (
        <>
          <Panel title="Details">
            <div className="grid gap-3 sm:grid-cols-3">
              <Labelled label={note ? `${kindWord} date` : tax ? "Invoice date" : "Proforma date"} hint={note && d.ref ? `Not before the invoice date (${formatDate(d.ref.docDate)}).` : undefined}>
                <Input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
              </Labelled>
              {note ? null : (
                <Labelled label="Credit days" hint="The payment falls due this many days after the invoice date.">
                  <Input value={creditDays} inputMode="numeric" onChange={(e) => setCreditDays(e.target.value)} />
                </Labelled>
              )}
              <Labelled label="Place of supply" hint={preview.mode ? (preview.mode === "IGST" ? "Another state: IGST is charged." : "Same state as the institute: CGST and SGST are charged.") : undefined}>
                <select className={selectCls} value={place} disabled={!can.override} onChange={(e) => setPlace(e.target.value)}>
                  <option value="">Choose the state</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </Labelled>
              {can.override && place && billTo.stateCode && place !== billTo.stateCode ? (
                <Labelled label="Why is the place of supply different?" hint="It follows the bill-to company's state. Only Accounts can change it, and the reason is kept in the History.">
                  <Input value={placeReason} maxLength={REASON_MAX} onChange={(e) => setPlaceReason(e.target.value)} />
                </Labelled>
              ) : null}
              <Labelled label="Kind attention">
                <Input value={texts.kindAttention} maxLength={DOC_LIMIT.short} onChange={(e) => setTexts({ ...texts, kindAttention: e.target.value })} />
              </Labelled>
              {note ? null : (
                <>
                  <Labelled label="Buyer's order number (PO)">
                    <Input value={texts.buyerRef} maxLength={DOC_LIMIT.short} onChange={(e) => setTexts({ ...texts, buyerRef: e.target.value })} />
                  </Labelled>
                  <Labelled label="Buyer's order date">
                    <Input type="date" value={buyerRefDate} onChange={(e) => setBuyerRefDate(e.target.value)} />
                  </Labelled>
                  <Labelled label="Our reference">
                    <Input value={texts.internalRef} maxLength={DOC_LIMIT.short} onChange={(e) => setTexts({ ...texts, internalRef: e.target.value })} />
                  </Labelled>
                  <Labelled label="Our reference date">
                    <Input type="date" value={internalRefDate} onChange={(e) => setInternalRefDate(e.target.value)} />
                  </Labelled>
                </>
              )}
            </div>
            {note ? (
              <div className="mt-3">
                <Labelled label="Reason" hint={`Why this ${kindWord.toLowerCase()} is made, for example a return, a lower rate or extra work. It is required and is printed on the ${kindWord.toLowerCase()}.`}>
                  <textarea className={textareaCls} rows={3} maxLength={DOC_LIMIT.notes} value={texts.notes} onChange={(e) => setTexts({ ...texts, notes: e.target.value })} />
                </Labelled>
              </div>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Labelled label="Payment terms">
                  <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.terms} value={texts.paymentTerms} onChange={(e) => setTexts({ ...texts, paymentTerms: e.target.value })} />
                </Labelled>
                <Labelled label="Delivery terms">
                  <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.terms} value={texts.deliveryTerms} onChange={(e) => setTexts({ ...texts, deliveryTerms: e.target.value })} />
                </Labelled>
                <Labelled label="Notes" hint="Printed under the lines.">
                  <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.notes} value={texts.notes} onChange={(e) => setTexts({ ...texts, notes: e.target.value })} />
                </Labelled>
              </div>
            )}
          </Panel>

          <Panel title="Customer">
            <div className="grid gap-3 lg:grid-cols-2">
              <PartyFields title="Invoice to (bill to)" value={billTo} onChange={(p) => { if (!place || place === billTo.stateCode) setPlace(p.stateCode); setBillTo(p); }} />
              <div className="flex min-w-0 flex-col gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={sameShip} onChange={(e) => setSameShip(e.target.checked)} /> Consignee (ship to) is the same as bill to
                </label>
                {sameShip ? <PartyBlock title="Consignee (ship to)" p={billTo} /> : <PartyFields title="Consignee (ship to)" value={shipTo} onChange={setShipTo} />}
              </div>
            </div>
          </Panel>

          <Panel title="What is billed">
            {note ? (
              <p className="mb-3 text-sm text-muted-foreground">The lines start as a copy of the invoice. Change the quantity or the rate to the amount this {kindWord.toLowerCase()} is for, and remove the lines it does not touch. Every line needs its HSN / SAC code.{doc.kind === "CREDIT" ? " A credit note cannot be for more than the invoice came to." : ""}</p>
            ) : (
              <p className="mb-3 text-sm text-muted-foreground">Rates are without tax; the tax is added on top. Lower a quantity to bill only part of the sales order. Every line needs its HSN / SAC code before a tax invoice can be raised.</p>
            )}
            <LinesEditor lines={lines} onChange={setLines} rates={data.gstRates} mode={preview.mode ?? "CGST_SGST"} leftBySoLine={note ? {} : d.leftBySoLine} rest={d.rest} />
            <div className="mt-4">
              <TotalsBox preview={preview} wordsOnly={wordsOnly} />
            </div>
          </Panel>

          {d.addable.length ? (
            <Panel title="More from the same PO">
              <p className="mb-3 text-sm text-muted-foreground">
                The customer ordered more than one quotation under PO {d.salesOrder?.poNumber}. Put what is left to bill on another of its sales orders on this invoice; the lines can be made smaller or taken out like any other line. What you typed above is saved first.
              </p>
              <ul className="flex flex-col gap-2">
                {d.addable.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                    <span className="min-w-0 wrap-anywhere">
                      Sales order {o.number} <span className="text-muted-foreground">(quotation {o.quotationNo}, {o.linesLeft} {o.linesLeft === 1 ? "line" : "lines"} left to bill)</span>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        run<{ added?: number }>(async () => {
                          const saved = await saveInvoiceAction(doc.id, form());
                          if (!saved.ok) return saved;
                          return addOrderToInvoiceDraftAction(doc.id, o.id);
                        }, `The lines of sales order ${o.number} are on the draft.`)
                      }
                    >
                      Add its lines
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {can.override && (note ? doc.kind === "CREDIT" : tax && d.po) ? (
            <Panel title={note ? "Going past the invoice amount" : "Going past the PO balance"}>
              <Labelled
                label={note ? "Reason (only needed if the credit notes would come to more than the invoice)" : "Reason (only needed if this invoice is more than what is left on the PO)"}
                hint="Only people who may override can do this. The reason is kept on the document and in History."
              >
                <textarea className={textareaCls} rows={2} maxLength={REASON_MAX} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
              </Labelled>
            </Panel>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => run(() => (note ? saveNoteAction : saveInvoiceAction)(doc.id, form()), "Saved.")}>
              {pending ? "Saving…" : "Save draft"}
            </Button>
            {can.raise ? (
              <Button
                type="button"
                disabled={pending}
                onClick={() =>
                  run<{ number?: string }>(async () => {
                    const saved = await (note ? saveNoteAction : saveInvoiceAction)(doc.id, form());
                    if (!saved.ok) return saved;
                    return note ? raiseNoteAction(doc.id, overrideReason) : raiseInvoiceAction(doc.id, overrideReason);
                  }, `The ${kindWord.toLowerCase()} is raised and numbered. It is now locked.`)
                }
              >
                Raise and number it
              </Button>
            ) : null}
            {can.discard ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  if (window.confirm("Discard this draft? It has no number, so nothing is lost but what you typed.")) run(() => (note ? discardNoteAction : discardInvoiceAction)(doc.id), "The draft was discarded.", () => router.push(d.ref ? `/invoicing/invoices/${d.ref.id}` : d.salesOrder ? `/invoicing/sales-orders/${d.salesOrder.id}` : "/invoicing/invoices"));
                }}
              >
                Discard the draft
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <Panel title="Details">
            <dl className="grid gap-3 sm:grid-cols-3">
              <Fact label={note ? `${kindWord} date` : tax ? "Invoice date" : "Proforma date"}>{formatDate(doc.docDate)}</Fact>
              {tax ? <Fact label="Due date">{doc.dueDate ? `${formatDate(doc.dueDate)} (${doc.creditDays} days)` : ""}</Fact> : null}
              {note ? <Fact label="Reason">{doc.notes}</Fact> : null}
              <Fact label="Place of supply">{INDIAN_STATES.find((s) => s.code === doc.placeOfSupplyCode)?.name}</Fact>
              <Fact label="Tax">{doc.taxMode === "IGST" ? "IGST" : "CGST + SGST"}</Fact>
              <Fact label="Kind attention">{doc.kindAttention}</Fact>
              {note ? null : (
                <>
                  <Fact label="Buyer's order number">{doc.buyerRef ? `${doc.buyerRef}${doc.buyerRefDate ? ` dated ${formatDate(doc.buyerRefDate)}` : ""}` : ""}</Fact>
                  <Fact label="Our reference">{doc.internalRef ? `${doc.internalRef}${doc.internalRefDate ? ` dated ${formatDate(doc.internalRefDate)}` : ""}` : ""}</Fact>
                  <Fact label="Payment terms">{doc.paymentTerms}</Fact>
                  <Fact label="Delivery terms">{doc.deliveryTerms}</Fact>
                  <Fact label="Notes">{doc.notes}</Fact>
                </>
              )}
            </dl>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <PartyBlock title="Invoice to (bill to)" p={doc.billTo} />
              <PartyBlock title="Consignee (ship to)" p={doc.shipTo} />
            </div>
          </Panel>

          <Panel title="What is billed">
            <PhoneLines
              lines={d.lines.map((l) => ({
                id: l.id,
                no: l.lineNo,
                description: l.description,
                facts: [
                  ["HSN / SAC", l.hsnSac],
                  ["Quantity", `${Number(l.qty)} ${l.uom}`],
                  ["Rate", rs(l.unitPrice)],
                  ["Discount %", String(Number(l.discountPct))],
                  ["GST %", String(Number(l.gstPct))],
                  ["Taxable", rs(l.taxable)],
                ],
              }))}
            />
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 pr-2">Description</th>
                    <th className="py-2 pr-2">HSN / SAC</th>
                    <th className="py-2 pr-2 text-right">Qty</th>
                    <th className="py-2 pr-2 text-right">Rate</th>
                    <th className="py-2 pr-2 text-right">Disc %</th>
                    <th className="py-2 pr-2 text-right">GST %</th>
                    <th className="py-2 text-right">Taxable</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {d.lines.map((l) => (
                    <tr key={l.id} className="align-top">
                      <td className="py-2 pr-2">{l.lineNo}</td>
                      <td className="py-2 pr-2 wrap-anywhere">{l.description}</td>
                      <td className="py-2 pr-2">{l.hsnSac}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">
                        {Number(l.qty)} {l.uom}
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">{rs(l.unitPrice)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{Number(l.discountPct)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{Number(l.gstPct)}</td>
                      <td className="py-2 text-right tabular-nums">{rs(l.taxable)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4">
              <TotalsBox preview={{ mode: doc.taxMode as "CGST_SGST" | "IGST", totals: totalsOf(doc) }} wordsOnly={wordsOnly} />
            </div>
          </Panel>

          {doc.status === "RAISED" && !note ? <NarrationPanel data={data} /> : null}
          {taxLike && doc.status !== "DRAFT" ? <EinvoicePanel data={data} /> : null}
          {doc.status === "RAISED" && tax ? <PaymentsPanel data={data} /> : null}
          {doc.status === "RAISED" && tax ? <NotesPanel data={data} /> : null}
          {doc.status === "RAISED" ? <EmailPanel data={data} /> : null}

          <div className="flex flex-wrap gap-2">
            {can.cancel ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={async () => {
                  if (tax) {
                    const why = await askReason({ title: "Ask to cancel this invoice", description: "The approval table decides. Nothing changes until it is approved; the invoice keeps its number. Write why it should be cancelled.", confirmLabel: "Ask for approval" });
                    if (why) run(() => askCancelInvoiceAction(doc.id, why), "Asked. It now waits for approval.");
                  } else {
                    const why = await askReason({ title: "Cancel this proforma invoice", description: "It keeps its number. Write why it is cancelled.", confirmLabel: "Cancel the proforma" });
                    if (why) run(() => cancelProformaAction(doc.id, why), "The proforma invoice was cancelled.");
                  }
                }}
              >
                {tax ? "Ask to cancel this invoice" : "Cancel this proforma invoice"}
              </Button>
            ) : null}
            {can.turn ? (
              <Button type="button" disabled={pending} onClick={() => run(() => startTaxFromProformaAction(doc.id), undefined, (r) => router.push(`/invoicing/invoices/${r.id}`))}>
                Turn into a tax invoice
              </Button>
            ) : null}
            {can.replace ? (
              <Button type="button" disabled={pending} onClick={() => run(() => startReplacementAction(doc.id), undefined, (r) => router.push(`/invoicing/invoices/${r.id}`))}>
                Start a replacement
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function totalsOf(x: { subtotal: string; discountTotal: string; taxableTotal: string; cgst: string; sgst: string; igst: string; roundOff: string; grandTotal: string }) {
  const p = (s: string) => Math.round(Number(s) * 100);
  return { lines: [], subtotalPaise: p(x.subtotal), discountPaise: p(x.discountTotal), taxablePaise: p(x.taxableTotal), cgstPaise: p(x.cgst), sgstPaise: p(x.sgst), igstPaise: p(x.igst), taxPaise: p(x.cgst) + p(x.sgst) + p(x.igst), exactPaise: p(x.grandTotal) - p(x.roundOff), roundOffPaise: p(x.roundOff), grandPaise: p(x.grandTotal) };
}

/**
 * The narration of a raised document: the one thing that can still be changed (by the people who made it), until the IRN is entered. After the
 * IRN nothing changes: a wrong invoice is cancelled and replaced.
 */
function NarrationPanel({ data }: { data: InvoicePageData }) {
  const [why, setWhy] = useState("");
  const doc = data.d.doc;
  const { pending, run } = useAct();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(doc.notes);
  return (
    <Panel
      title="Narration"
      action={data.can.narration && !open ? <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Change</Button> : undefined}
    >
      {!open ? (
        <>
          <p className="wrap-anywhere whitespace-pre-wrap text-base">{doc.notes || <span className="text-muted-foreground">No narration.</span>}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {doc.irn
              ? "This invoice has its IRN, so nothing on it can change any more. If it is wrong, cancel it with a reason and make a new one."
              : "The narration is the only thing that can change after raising, until the IRN is entered. Every change is kept in History."}
          </p>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <Labelled label="Narration" hint={`Printed on the invoice as its notes. Up to ${DOC_LIMIT.notes} letters.`}>
            <Input value={text} maxLength={DOC_LIMIT.notes} onChange={(e) => setText(e.target.value)} />
          </Labelled>
          <Labelled label="Why is it changing?" hint="Kept in History. Not printed.">
            <Input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
          </Labelled>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={pending} onClick={() => { setText(doc.notes); setOpen(false); }}>Cancel</Button>
            <Button type="button" disabled={pending} onClick={() => run(() => saveNarrationAction(doc.id, text, why), "Narration saved", () => { setWhy(""); setOpen(false); })}>{pending ? "Saving…" : "Save the narration"}</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

/** The e-invoice details of a raised tax invoice: shown to everyone who sees it; typed in only by people with invoicing.einvoice. */
function EinvoicePanel({ data }: { data: InvoicePageData }) {
  const doc = data.d.doc;
  const { pending, run } = useAct();
  const [e, setE] = useState({ irn: doc.irn ?? "", ackNo: doc.ackNo ?? "", ackAt: dateToIst(doc.ackAt), signedQr: doc.signedQr ?? "", ewayNo: doc.ewayNo ?? "", ewayAt: dateToIst(doc.ewayAt), transportMode: doc.transportMode ?? "" });
  const [open, setOpen] = useState(false);
  const set = (k: keyof typeof e, v: string) => setE({ ...e, [k]: v });
  const entered = !!doc.irn;
  return (
    <Panel
      title="E-invoice details"
      action={data.can.einvoice && !open ? <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>{entered || doc.ewayNo ? "Change" : "Enter the details"}</Button> : undefined}
    >
      {doc.unregisteredBuyer ? <p className="mb-2 text-sm text-muted-foreground">{UNREGISTERED_BUYER}: this invoice has no IRN.</p> : null}
      {!open ? (
        <dl className="grid gap-3 sm:grid-cols-3">
          {doc.unregisteredBuyer ? null : <Fact label="IRN">{doc.irn ?? EINVOICE_NOT_ENTERED}</Fact>}
          {doc.irn ? <Fact label="Acknowledgement no">{doc.ackNo}</Fact> : null}
          {doc.irn ? <Fact label="Acknowledged on">{doc.ackAt ? `${formatDate(doc.ackAt)} ${dateToIst(doc.ackAt).slice(11)}` : ""}</Fact> : null}
          {doc.ewayNo ? <Fact label="E-way bill">{`${doc.ewayNo}${doc.ewayAt ? ` · ${formatDate(doc.ewayAt)}` : ""}`}</Fact> : null}
          {doc.transportMode ? <Fact label="Transport">{doc.transportMode}</Fact> : null}
        </dl>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Copy these from the e-invoice portal, where the IRN was made. ERPOne does not connect to the portal. An empty form clears the details.</p>
          {doc.unregisteredBuyer ? null : (
            <>
              <Labelled label="IRN" hint="64 letters and digits.">
                <Input value={e.irn} onChange={(x) => set("irn", x.target.value)} maxLength={80} />
              </Labelled>
              <div className="grid gap-3 sm:grid-cols-2">
                <Labelled label="Acknowledgement number">
                  <Input value={e.ackNo} inputMode="numeric" onChange={(x) => set("ackNo", x.target.value)} maxLength={20} />
                </Labelled>
                <Labelled label="Acknowledgement date and time">
                  <Input type="datetime-local" value={e.ackAt} onChange={(x) => set("ackAt", x.target.value)} />
                </Labelled>
              </div>
              <Labelled label="Signed QR text" hint="Paste the long text of the signed QR code. The QR picture on the invoice is drawn from it.">
                <textarea className={textareaCls} rows={3} value={e.signedQr} onChange={(x) => set("signedQr", x.target.value)} maxLength={4000} />
              </Labelled>
            </>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Labelled label="E-way bill number" hint="12 digits.">
              <Input value={e.ewayNo} inputMode="numeric" onChange={(x) => set("ewayNo", x.target.value)} maxLength={12} />
            </Labelled>
            <Labelled label="E-way bill date and time">
              <Input type="datetime-local" value={e.ewayAt} onChange={(x) => set("ewayAt", x.target.value)} />
            </Labelled>
            <Labelled label="Mode of transport">
              <select className={selectCls} value={e.transportMode} onChange={(x) => set("transportMode", x.target.value)}>
                <option value="">Not entered</option>
                {TRANSPORT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </Labelled>
          </div>
          <div className="flex gap-2">
            <Button type="button" disabled={pending} onClick={() => run(() => saveEinvoiceAction(doc.id, e), "Saved.", () => setOpen(false))}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
