"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormDialog, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askCancelSalesOrderAction, confirmSalesOrderAction, discardSalesOrderAction, reviseSalesOrderPoAction, saveSalesOrderAction, startInvoiceAction } from "@/lib/actions/invoicing";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { REASON_MAX } from "@/lib/reason";
import { INDIAN_STATES } from "@/lib/india";
import type { SalesOrderPageData } from "@/lib/invoicing-docs-data";
import { DOC_LIMIT, parseRupees, type RawLine } from "@/lib/invoicing/docs";
import { toPaise } from "@/lib/invoicing/calc";
import { poAmountDifference } from "@/lib/invoicing/po-balance";
import { previewDocument } from "@/lib/invoicing/preview";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { OutsourcedWork } from "./project-panel";
import { Fact, KIND_TAG, LinesEditor, Notice, PartyBlock, PartyFields, PhoneLines, StatusTag, TotalsBox, rs } from "./doc-parts";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

/** A sales order: a draft is typed and saved here; a confirmed one is shown, with its PO, its invoices and the cancel request. */
export function SalesOrderView({ data, uploadEnv }: { data: SalesOrderPageData; uploadEnv: BlobEnv }) {
  const { d, can, rounding, wordsOnly } = data;
  const so = d.so;
  /** Nothing is left on any line: starting an invoice would only be refused, so the buttons are not offered. */
  const allBilled = d.lines.length > 0 && d.lines.every((l) => Number(l.leftQty) <= 0.0005);
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [soDate, setSoDate] = useState(so.soDate);
  const [placeReason, setPlaceReason] = useState("");
  const [billTo, setBillTo] = useState<InvoiceParty>(so.billTo);
  const [shipTo, setShipTo] = useState<InvoiceParty>(so.shipTo);
  const [sameShip, setSameShip] = useState(JSON.stringify(so.billTo) === JSON.stringify(so.shipTo));
  const [place, setPlace] = useState(so.placeOfSupplyCode);
  const [texts, setTexts] = useState({ kindAttention: so.kindAttention, paymentTerms: so.paymentTerms, deliveryTerms: so.deliveryTerms, otherReference: so.otherReference, dispatchThrough: so.dispatchThrough, destination: so.destination, narration: so.narration });
  const [po, setPo] = useState({ number: so.poNumber, date: so.poDate ?? "", amount: so.poAmount ?? "", fileId: so.poFileId });
  const [lines, setLines] = useState<RawLine[]>(d.lines.map((l) => ({ description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct, dueOn: l.dueOn })));
  const [revising, setRevising] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const editing = can.edit;
  const ship = sameShip ? billTo : shipTo;
  const preview = previewDocument(lines, data.homeStateCode, place, rounding);
  const form = () => ({ soDate, billTo, shipTo: ship, placeOfSupplyCode: place, placeReason, texts, po: { number: po.number, date: po.date || null, amount: po.amount, fileId: po.fileId }, lines });
  const num = (k: keyof typeof texts, label: string, max = DOC_LIMIT.short) => (
    <Labelled label={label}>
      <Input value={texts[k]} maxLength={max} disabled={!editing} onChange={(e) => setTexts({ ...texts, [k]: e.target.value })} />
    </Labelled>
  );

  // A warning, never a block (Issue #112): the order total against the PO amount the customer sent, where one is recorded. While editing it follows the boxes.
  const poDiff = poAmountDifference(
    editing
      ? { totalPaise: preview.totals.grandPaise, poAmountPaise: po.amount.trim() ? parseRupees(po.amount) : null }
      : { totalPaise: toPaise(so.grandTotal), poAmountPaise: so.poAmount ? toPaise(so.poAmount) : null },
  );
  const heading = so.number ? `Sales order ${so.number}` : "Sales order (draft)";
  const pdf = `/invoicing/sales-orders/${so.id}/pdf`;

  return (
    <div className="flex flex-col gap-4">
      {reasonDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold wrap-anywhere">
            {heading} <StatusTag status={so.status} />
          </h1>
          <p className="text-muted-foreground wrap-anywhere">
            {d.company} · from{" "}
            <Link href={`/quotations/${so.quotationId}`} className={linkCls}>
              quotation {d.quotationNo}
            </Link>
            {so.projectId && d.projectRef ? (
              <>
                {" "}
                ·{" "}
                <Link href={`/projects/${so.projectId}`} className={linkCls}>
                  project {d.projectRef}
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
          <HistoryButton kind="sales_order" id={so.id} name={heading} />
        </div>
      </div>

      {data.notice && so.status === "DRAFT" ? <Notice>{data.notice}</Notice> : null}
      {poDiff && so.status !== "CANCELLED" ? <Notice>{poDiff}</Notice> : null}
      {d.cancelRequest ? (
        <Notice tone="info">
          A request to cancel this order is waiting for approval.{" "}
          <Link href={d.cancelRequest.link ?? "/approvals"} className={linkCls}>
            See the request
          </Link>
        </Notice>
      ) : null}
      {data.outsourced.length ? (
        <Panel title="Work done by a vendor">
          <p className="mb-3 text-sm text-muted-foreground">For staff only: none of this is printed on the sales order or the invoice.</p>
          <OutsourcedWork rows={data.outsourced} />
        </Panel>
      ) : null}
      {so.status === "CANCELLED" ? (
        <Notice tone="info">
          This sales order was cancelled{so.cancelledAt ? ` on ${formatDate(so.cancelledAt)}` : ""}. Reason: {so.cancelReason}. Its number stays on record.
        </Notice>
      ) : null}

      {editing ? (
        <>
          <Panel title="Order details">
            <div className="grid gap-3 sm:grid-cols-2">
              <Labelled label="Sales order date">
                <Input type="date" value={soDate} onChange={(e) => setSoDate(e.target.value)} />
              </Labelled>
              <Labelled label="Place of supply" hint={preview.mode ? (preview.mode === "IGST" ? `Another state than ${data.homeStateName || "the institute's"}: IGST is charged.` : `Same state as the institute: CGST and SGST are charged.`) : "The state the service is supplied in. It decides CGST and SGST or IGST."}>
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
              {num("kindAttention", "Kind attention")}
              {num("otherReference", "Other reference")}
              {num("dispatchThrough", "Dispatched through")}
              {num("destination", "Destination")}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Labelled label="Payment terms">
                <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.terms} value={texts.paymentTerms} onChange={(e) => setTexts({ ...texts, paymentTerms: e.target.value })} />
              </Labelled>
              <Labelled label="Delivery terms">
                <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.terms} value={texts.deliveryTerms} onChange={(e) => setTexts({ ...texts, deliveryTerms: e.target.value })} />
              </Labelled>
              <Labelled label="Narration" hint="Printed on the order. It starts as the quotation number.">
                <Input value={texts.narration} maxLength={DOC_LIMIT.narration} onChange={(e) => setTexts({ ...texts, narration: e.target.value })} />
              </Labelled>
            </div>
          </Panel>

          <Panel title="Customer">
            <div className="grid gap-3 lg:grid-cols-2">
              <PartyFields title="Bill to" value={billTo} onChange={(p) => { if (!place || place === billTo.stateCode) setPlace(p.stateCode); setBillTo(p); }} />
              <div className="flex min-w-0 flex-col gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={sameShip} onChange={(e) => setSameShip(e.target.checked)} /> Ship to is the same as bill to
                </label>
                {sameShip ? <PartyBlock title="Ship to" p={billTo} /> : <PartyFields title="Ship to" value={shipTo} onChange={setShipTo} />}
              </div>
            </div>
          </Panel>

          <Panel title="Customer's purchase order (PO)">
            <p className="mb-2 text-sm text-muted-foreground">The PO is recorded for the customer when its number, date and amount are all filled in. Until then it is kept on this order only.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Labelled label="PO number">
                <Input value={po.number} maxLength={DOC_LIMIT.poNumber} onChange={(e) => setPo({ ...po, number: e.target.value })} />
              </Labelled>
              <Labelled label="PO date">
                <Input type="date" value={po.date} onChange={(e) => setPo({ ...po, date: e.target.value })} />
              </Labelled>
              <Labelled label="PO amount (₹)">
                <Input value={po.amount} inputMode="decimal" onChange={(e) => setPo({ ...po, amount: e.target.value })} />
              </Labelled>
            </div>
            <div className="mt-3 text-sm">
              <p className="mb-1 font-medium">PO file</p>
              {po.fileId ? (
                <p>
                  <a className={linkCls} href={`/api/files/${po.fileId}`} target="_blank" rel="noreferrer">
                    Open the PO file
                  </a>{" "}
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPo({ ...po, fileId: null })}>
                    Remove
                  </Button>
                </p>
              ) : (
                <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setPo({ ...po, fileId: f[0]?.id ?? null })} id="po-file" />
              )}
            </div>
          </Panel>

          <Panel title="What is ordered">
            <p className="mb-3 text-sm text-muted-foreground">Rates are without tax; the tax is added on top. The discount is the quotation&apos;s.</p>
            <LinesEditor lines={lines} onChange={setLines} withDueOn rates={data.gstRates} mode={preview.mode ?? "CGST_SGST"} />
            <div className="mt-4">
              <TotalsBox preview={preview} wordsOnly={wordsOnly} />
            </div>
          </Panel>

          {can.override && po.number.trim() && po.amount.trim() ? (
            <Panel title="Going past the PO amount">
              <Labelled label="Reason (only needed if the orders on this PO come to more than the PO amount)" hint="Only people who may override can do this. The reason is kept on the order and in History.">
                <textarea className={textareaCls} rows={2} maxLength={REASON_MAX} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
              </Labelled>
            </Panel>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => run(() => saveSalesOrderAction(so.id, form()), "Saved.")}>
              {pending ? "Saving…" : "Save draft"}
            </Button>
            {can.confirm ? (
              <Button
                type="button"
                variant="default"
                disabled={pending}
                onClick={() =>
                  run<{ number?: string }>(async () => {
                    const saved = await saveSalesOrderAction(so.id, form());
                    return saved.ok ? confirmSalesOrderAction(so.id, overrideReason) : saved;
                  }, "The sales order is confirmed and numbered.")
                }
              >
                Confirm and number it
              </Button>
            ) : null}
            {can.discard ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  if (window.confirm("Discard this draft? It has no number, so nothing is lost but what you typed.")) run(() => discardSalesOrderAction(so.id), "The draft was discarded.", () => router.push("/invoicing/sales-orders"));
                }}
              >
                Discard the draft
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <Panel title="Order details">
            <dl className="grid gap-3 sm:grid-cols-3">
              <Fact label="Date">{formatDate(so.soDate)}</Fact>
              <Fact label="Place of supply">{INDIAN_STATES.find((s) => s.code === so.placeOfSupplyCode)?.name}</Fact>
              <Fact label="Tax">{so.taxMode === "IGST" ? "IGST" : "CGST + SGST"}</Fact>
              <Fact label="Kind attention">{so.kindAttention}</Fact>
              <Fact label="Other reference">{so.otherReference}</Fact>
              <Fact label="Dispatched through">{so.dispatchThrough}</Fact>
              <Fact label="Destination">{so.destination}</Fact>
              <Fact label="Payment terms">{so.paymentTerms}</Fact>
              <Fact label="Delivery terms">{so.deliveryTerms}</Fact>
              <Fact label="Narration">{so.narration}</Fact>
            </dl>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <PartyBlock title="Bill to" p={so.billTo} />
              <PartyBlock title="Ship to" p={so.shipTo} />
            </div>
          </Panel>

          <Panel title="Customer's purchase order (PO)" action={can.revisePo ? <Button type="button" variant="outline" size="sm" onClick={() => setRevising(true)}>{so.poNumber ? "Record a revised PO" : "Record the PO"}</Button> : undefined}>
            {so.poNumber ? (
              <dl className="grid gap-3 sm:grid-cols-4">
                <Fact label="PO number">{so.poNumber}</Fact>
                <Fact label="PO date">{so.poDate ? formatDate(so.poDate) : ""}</Fact>
                <Fact label="PO amount">{so.poAmount ? rs(so.poAmount) : ""}</Fact>
                <Fact label="PO file">
                  {so.poFileId ? (
                    <a className={linkCls} href={`/api/files/${so.poFileId}`} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  ) : (
                    ""
                  )}
                </Fact>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">No PO has been recorded on this order yet.</p>
            )}
            {d.po ? (
              <p className="mt-3 rounded-xl border bg-muted/30 p-3 text-sm">
                PO {d.po.poNumber}: {rs(d.po.poAmount)} · invoiced so far {rs(d.po.invoiced)} · <span className="font-semibold">left on the PO {rs(d.po.balance)}</span>
                {d.po.orders.length > 1 ? ` · shared by ${d.po.orders.length} sales orders` : ""}
              </p>
            ) : null}
            {so.poHistory.length ? (
              <div className="mt-3">
                <p className="mb-1 text-sm font-medium">Earlier POs on this order</p>
                <ul className="flex flex-col divide-y text-sm">
                  {so.poHistory.map((h, i) => (
                    <li key={i} className="py-2 wrap-anywhere">
                      {h.number || "(no number)"}
                      {h.date ? ` dated ${formatDate(h.date)}` : ""}
                      {h.amount ? `, ${rs(h.amount)}` : ""} — replaced on {formatDate(h.changedAt)} by {h.changedBy}. Reason: {h.reason}
                      {h.fileId ? (
                        <>
                          {" "}
                          <a className={linkCls} href={`/api/files/${h.fileId}`} target="_blank" rel="noreferrer">
                            Open the file
                          </a>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Panel>

          <Panel title="What is ordered">
            <PhoneLines
              lines={d.lines.map((l) => ({
                id: l.id,
                no: l.lineNo,
                description: l.description,
                facts: [
                  ["HSN / SAC", l.hsnSac],
                  ["Due on", formatDate(l.dueOn)],
                  ["Quantity", `${Number(l.qty)} ${l.uom}`],
                  ["Rate", rs(l.unitPrice)],
                  ["Discount %", String(Number(l.discountPct))],
                  ["GST %", String(Number(l.gstPct))],
                  ["Billed / left", `${Number(l.billedQty)} / ${Number(l.leftQty)}`],
                ],
              }))}
            />
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead className="text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 pr-2">Description</th>
                    <th className="py-2 pr-2">HSN / SAC</th>
                    <th className="py-2 pr-2">Due on</th>
                    <th className="py-2 pr-2 text-right">Qty</th>
                    <th className="py-2 pr-2 text-right">Rate</th>
                    <th className="py-2 pr-2 text-right">Disc %</th>
                    <th className="py-2 pr-2 text-right">GST %</th>
                    <th className="py-2 text-right">Billed / left</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {d.lines.map((l) => (
                    <tr key={l.id} className="align-top">
                      <td className="py-2 pr-2">{l.lineNo}</td>
                      <td className="py-2 pr-2 wrap-anywhere">{l.description}</td>
                      <td className="py-2 pr-2">{l.hsnSac}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{formatDate(l.dueOn)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">
                        {Number(l.qty)} {l.uom}
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">{rs(l.unitPrice)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{Number(l.discountPct)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{Number(l.gstPct)}</td>
                      <td className="py-2 text-right tabular-nums">
                        {Number(l.billedQty)} / {Number(l.leftQty)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4">
              <TotalsBox preview={{ mode: so.taxMode as "CGST_SGST" | "IGST", totals: totalsOf(so) }} wordsOnly={wordsOnly} />
            </div>
          </Panel>

          <Panel title="Invoices on this order">
            {d.docs.length ? (
              <ul className="mb-3 flex flex-col divide-y text-sm">
                {d.docs.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center gap-2 py-2">
                    <Link href={`/invoicing/invoices/${x.id}`} className={linkCls}>
                      {x.number ?? `${KIND_TAG[x.kind] ?? "Document"} (draft)`}
                    </Link>
                    <span className="text-muted-foreground">{KIND_TAG[x.kind]}</span>
                    <StatusTag status={x.status} />
                    <span className="text-muted-foreground">{formatDate(x.docDate)}</span>
                    <span className="ml-auto font-medium tabular-nums">{rs(x.grandTotal)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-3 text-sm text-muted-foreground">Nothing has been billed on this order yet.</p>
            )}
            {can.raise && !allBilled ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={pending} onClick={() => run(() => startInvoiceAction(so.id, "TAX"), undefined, (r) => router.push(`/invoicing/invoices/${r.id}`))}>
                  Make a tax invoice
                </Button>
                <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => startInvoiceAction(so.id, "PROFORMA"), undefined, (r) => router.push(`/invoicing/invoices/${r.id}`))}>
                  Make a proforma invoice
                </Button>
              </div>
            ) : null}
            <p className="mt-2 text-sm text-muted-foreground">
              {allBilled ? "Everything on this order has been billed, so there is nothing left to make an invoice for." : "An invoice starts with everything not yet billed. Lower the quantity on a line to bill only part of the order."}
            </p>
          </Panel>

          {can.cancel ? (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={async () => {
                  const why = await askReason({ title: "Ask to cancel this sales order", description: "The approval table decides. Nothing changes until it is approved. Write why it should be cancelled.", confirmLabel: "Ask for approval" });
                  if (why) run(() => askCancelSalesOrderAction(so.id, why), "Asked. It now waits for approval.");
                }}
              >
                Ask to cancel this order
              </Button>
            </div>
          ) : null}
        </>
      )}

      {revising ? <ReviseDialog soId={so.id} current={{ number: so.poNumber, date: so.poDate ?? "", amount: so.poAmount ?? "" }} uploadEnv={uploadEnv} onClose={() => setRevising(false)} needAll={so.status === "CONFIRMED"} /> : null}
    </div>
  );
}

function totalsOf(so: { subtotal: string; discountTotal: string; taxableTotal: string; cgst: string; sgst: string; igst: string; roundOff: string; grandTotal: string }) {
  const p = (s: string) => Math.round(Number(s) * 100);
  return { lines: [], subtotalPaise: p(so.subtotal), discountPaise: p(so.discountTotal), taxablePaise: p(so.taxableTotal), cgstPaise: p(so.cgst), sgstPaise: p(so.sgst), igstPaise: p(so.igst), taxPaise: p(so.cgst) + p(so.sgst) + p(so.igst), exactPaise: p(so.grandTotal) - p(so.roundOff), roundOffPaise: p(so.roundOff), grandPaise: p(so.grandTotal) };
}

function ReviseDialog({ soId, current, uploadEnv, onClose, needAll }: { soId: string; current: { number: string; date: string; amount: string }; uploadEnv: BlobEnv; onClose: () => void; needAll: boolean }) {
  const { pending, run } = useAct();
  const [po, setPo] = useState({ ...current, fileId: null as string | null });
  const [why, setWhy] = useState("");
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={current.number ? "Record a revised PO" : "Record the PO"}
      description={`The old PO stays on the order with who changed it and why.${needAll ? " A confirmed order needs the PO number, date and amount." : ""}`}
      submitLabel="Save"
      pending={pending}
      onSubmit={() => run(() => reviseSalesOrderPoAction(soId, { number: po.number, date: po.date || null, amount: po.amount, fileId: po.fileId }, why), "The PO was recorded.", onClose)}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Labelled label="PO number">
          <Input value={po.number} maxLength={DOC_LIMIT.poNumber} onChange={(e) => setPo({ ...po, number: e.target.value })} />
        </Labelled>
        <Labelled label="PO date">
          <Input type="date" value={po.date} onChange={(e) => setPo({ ...po, date: e.target.value })} />
        </Labelled>
        <Labelled label="PO amount (₹)">
          <Input value={po.amount} inputMode="decimal" onChange={(e) => setPo({ ...po, amount: e.target.value })} />
        </Labelled>
      </div>
      <div className="text-sm">
        <p className="mb-1 font-medium">PO file</p>
        {po.fileId ? (
          <p>
            File uploaded.{" "}
            <Button type="button" variant="ghost" size="sm" onClick={() => setPo({ ...po, fileId: null })}>
              Remove
            </Button>
          </p>
        ) : (
          <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setPo({ ...po, fileId: f[0]?.id ?? null })} id="po-file-revised" />
        )}
      </div>
      <Labelled label="Why is it recorded or changed?" hint="At least 5 letters.">
        <textarea className={textareaCls} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} />
      </Labelled>
    </FormDialog>
  );
}
