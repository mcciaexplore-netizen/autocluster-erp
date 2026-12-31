"use client";

import { CODE_NEEDED } from "@/lib/quotes/line-codes";
import { Plus, Search, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { FormDialog, Tag } from "@/components/projects/ui";
import { Labelled, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchHsnAction } from "@/lib/actions/invoicing";
import { invoiceWords } from "@/lib/invoicing/calc";
import { DOC_LIMIT, parsePct, type RawLine } from "@/lib/invoicing/docs";
import { PARTY_LIMIT } from "@/lib/invoicing/parties";
import type { Rest } from "@/lib/invoicing/order-rest";
import { previewTotals, type Preview } from "@/lib/invoicing/preview";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { INDIAN_STATES } from "@/lib/india";
import { cn } from "@/lib/utils";
import { rupees } from "./format";

// Shared with the server screens, so they live in ./format (a server component cannot call a function from this client file).
export { KIND_TAG, rs, rupees } from "./format";

export const STATUS_WORDS: Record<string, { label: string; tone: "plain" | "info" | "ok" | "cancelled" }> = {
  DRAFT: { label: "Draft", tone: "plain" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  RAISED: { label: "Raised", tone: "ok" },
  CANCELLED: { label: "Cancelled", tone: "cancelled" },
};

export function StatusTag({ status }: { status: string }) {
  const s = STATUS_WORDS[status] ?? STATUS_WORDS.DRAFT;
  return <Tag tone={s.tone}>{s.label}</Tag>;
}

export function Notice({ tone = "warn", children }: { tone?: "warn" | "info"; children: React.ReactNode }) {
  return <p className={cn("rounded-xl border p-3 text-sm wrap-anywhere", tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-300 bg-sky-50 text-sky-900")}>{children}</p>;
}

/** One side of the document: the company as it is on this document (a later change in the CRM never changes it). */
export function PartyFields({ title, value, onChange, disabled }: { title: string; value: InvoiceParty; onChange: (p: InvoiceParty) => void; disabled?: boolean }) {
  const set = <K extends keyof InvoiceParty>(k: K, v: InvoiceParty[K]) => onChange({ ...value, [k]: v });
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-xl border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold text-primary">{title}</legend>
      <Labelled label="Company name">
        <Input value={value.name} maxLength={PARTY_LIMIT.name} onChange={(e) => set("name", e.target.value)} />
      </Labelled>
      <Labelled label="Address" hint={`One line each, up to ${PARTY_LIMIT.addressLines} lines.`}>
        <textarea className={textareaCls} rows={3} value={value.addressLines.join("\n")} onChange={(e) => set("addressLines", e.target.value.split("\n"))} />
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="City">
          <Input value={value.city} maxLength={PARTY_LIMIT.city} onChange={(e) => set("city", e.target.value)} />
        </Labelled>
        <Labelled label="Pincode">
          <Input value={value.pincode} inputMode="numeric" maxLength={6} onChange={(e) => set("pincode", e.target.value)} />
        </Labelled>
        <Labelled label="State">
          <select className={selectCls} value={value.stateCode} onChange={(e) => onChange({ ...value, stateCode: e.target.value, stateName: INDIAN_STATES.find((s) => s.code === e.target.value)?.name ?? "" })}>
            <option value="">Choose the state</option>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="Registered for GST?">
          <select className={selectCls} value={value.gstRegistered == null ? "" : String(value.gstRegistered)} onChange={(e) => set("gstRegistered", e.target.value === "" ? null : e.target.value === "true")}>
            <option value="">Not known</option>
            <option value="true">Yes, registered</option>
            <option value="false">No, not registered</option>
          </select>
        </Labelled>
        <Labelled label="GST number">
          <Input value={value.gstin} maxLength={15} className="uppercase" onChange={(e) => set("gstin", e.target.value.toUpperCase())} />
        </Labelled>
        <Labelled label="PAN">
          <Input value={value.pan} maxLength={10} className="uppercase" onChange={(e) => set("pan", e.target.value.toUpperCase())} />
        </Labelled>
      </div>
    </fieldset>
  );
}

export const blankLine = (over: Partial<RawLine> = {}): RawLine => ({ description: "", hsnSac: "", uom: "", qty: "1", unitPrice: "", discountPct: "0", gstPct: "", dueOn: "", ...over });

/** The lines of a document. `leftBySoLine`: for an invoice, how much of each sales order line can still be billed. */
export function LinesEditor({
  lines,
  onChange,
  disabled,
  withDueOn,
  rates,
  mode,
  leftBySoLine,
  rest,
  allowAdd = true,
}: {
  lines: RawLine[];
  onChange: (l: RawLine[]) => void;
  disabled?: boolean;
  withDueOn?: boolean;
  rates: number[];
  mode: "CGST_SGST" | "IGST";
  leftBySoLine?: Record<string, string>;
  /** What is left of the money of the order this invoice bills. */
  rest?: Rest | null;
  allowAdd?: boolean;
}) {
  const [lookup, setLookup] = useState<number | null>(null);
  const set = (i: number, patch: Partial<RawLine>) => onChange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  // A saved rate comes back as "18.00"; the options are "18".
  const ratePick = (v: string) => {
    const n = parsePct(v);
    return n == null ? "" : String(n);
  };
  const rateOptions = [...new Set([...rates, ...lines.map((l) => parsePct(l.gstPct)).filter((n): n is number => n != null)])].sort((a, b) => a - b);
  // Each line with its share of the document's discount and tax, as it will be saved.
  const calcs = previewTotals(lines, mode, "NONE", rest).lines;
  return (
    <div className="flex flex-col gap-3">
      {lines.map((l, i) => {
        const calc = calcs[i];
        const left = l.salesOrderLineId && leftBySoLine ? leftBySoLine[l.salesOrderLineId] : undefined;
        return (
          <div key={i} className="flex min-w-0 flex-col gap-3 rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-primary">Line {i + 1}</span>
              {!disabled && lines.length > 1 ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => onChange(lines.filter((_, k) => k !== i))} aria-label={`Remove line ${i + 1}`}>
                  <Trash2 className="size-4" aria-hidden /> Remove
                </Button>
              ) : null}
            </div>
            <Labelled label="Description">
              <textarea className={textareaCls} rows={2} maxLength={DOC_LIMIT.description} value={l.description} disabled={disabled} onChange={(e) => set(i, { description: e.target.value })} />
            </Labelled>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Labelled label="HSN / SAC" className="sm:col-span-1" hint={!disabled && !l.hsnSac.trim() ? <span className="font-medium text-amber-800">{CODE_NEEDED}</span> : undefined}>
                <div className="flex gap-1">
                  <Input value={l.hsnSac} maxLength={DOC_LIMIT.hsnSac} className="uppercase" disabled={disabled} onChange={(e) => set(i, { hsnSac: e.target.value.toUpperCase() })} />
                  {!disabled ? (
                    <Button type="button" variant="outline" size="icon" onClick={() => setLookup(i)} aria-label="Look up in the HSN / SAC list">
                      <Search className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </Labelled>
              <Labelled label="Quantity" hint={left != null ? `Left to bill: ${left}` : undefined}>
                <Input value={l.qty} inputMode="decimal" disabled={disabled} onChange={(e) => set(i, { qty: e.target.value })} />
              </Labelled>
              <Labelled label="Unit">
                <Input value={l.uom} maxLength={DOC_LIMIT.uom} disabled={disabled} onChange={(e) => set(i, { uom: e.target.value })} />
              </Labelled>
              <Labelled label="Rate (₹, without tax)">
                <Input value={l.unitPrice} inputMode="decimal" disabled={disabled} onChange={(e) => set(i, { unitPrice: e.target.value })} />
              </Labelled>
              <Labelled label="Discount %">
                <Input value={l.discountPct} inputMode="decimal" disabled={disabled} onChange={(e) => set(i, { discountPct: e.target.value })} />
              </Labelled>
              <Labelled label="GST rate %">
                <select className={selectCls} value={ratePick(l.gstPct)} disabled={disabled} onChange={(e) => set(i, { gstPct: e.target.value })}>
                  <option value="">Choose</option>
                  {rateOptions.map((r) => (
                    <option key={r} value={String(r)}>
                      {r}%
                    </option>
                  ))}
                </select>
              </Labelled>
            </div>
            {withDueOn ? (
              <Labelled label="Due on" hint="The date the work is due. It starts as the order date.">
                <Input type="date" value={l.dueOn ?? ""} disabled={disabled} onChange={(e) => set(i, { dueOn: e.target.value })} className="sm:max-w-56" />
              </Labelled>
            ) : null}
            <p className="text-sm text-muted-foreground">
              Taxable {rupees(calc.taxablePaise)} · {mode === "IGST" ? `IGST ${rupees(calc.igstPaise)}` : `CGST ${rupees(calc.cgstPaise)} + SGST ${rupees(calc.sgstPaise)}`} · Line total <span className="font-medium text-foreground">{rupees(calc.totalPaise)}</span>
            </p>
          </div>
        );
      })}
      {!disabled && allowAdd ? (
        <Button type="button" variant="outline" className="self-start" onClick={() => onChange([...lines, blankLine({ dueOn: lines.at(-1)?.dueOn ?? "", gstPct: lines.at(-1)?.gstPct ?? "" })])}>
          <Plus aria-hidden /> Add a line
        </Button>
      ) : null}
      {lookup != null ? (
        <HsnLookup
          onClose={() => setLookup(null)}
          onPick={(p) => {
            set(lookup, { hsnSac: p.code, uom: lines[lookup].uom || p.uom, gstPct: p.gstRate ? String(Number(p.gstRate)) : lines[lookup].gstPct });
            setLookup(null);
          }}
        />
      ) : null}
    </div>
  );
}

type Hit = { id: number; name: string; code: string; uom: string; gstRate: string; deptCode: string };

function HsnLookup({ onClose, onPick }: { onClose: () => void; onPick: (h: Hit) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const search = () =>
    start(async () => {
      const r = await searchHsnAction(q);
      if (!r.ok) {
        setMessage(r.message);
        setHits(null);
        return;
      }
      setMessage(null);
      setHits(r.data.rows);
    });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Look up an HSN / SAC code" description="Search the list Accounts keeps in Settings > Invoicing." submitLabel="Search" pending={pending} onSubmit={search}>
      <Labelled label="Words from the service, or the code">
        <Input value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </Labelled>
      {message ? <Notice>{message}</Notice> : null}
      {hits ? (
        hits.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" className="flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => onPick(h)}>
                  <span className="font-medium wrap-anywhere">{h.name}</span>
                  <span className="text-muted-foreground">
                    Code {h.code || "not set"}
                    {h.uom ? ` · ${h.uom}` : ""}
                    {h.gstRate ? ` · GST ${Number(h.gstRate)}%` : " · no GST rate set yet"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing found. You can type the code yourself.</p>
        )
      ) : null}
    </FormDialog>
  );
}

/** The totals box under the lines. */
export function TotalsBox({ preview, wordsOnly }: { preview: Preview; wordsOnly: boolean }) {
  const t = preview.totals;
  const row = (label: string, value: string, strong?: boolean) => (
    <div className={cn("flex justify-between gap-4", strong && "border-t pt-2 text-base font-semibold")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
  return (
    <div className="ml-auto flex w-full max-w-md flex-col gap-2 rounded-xl border bg-muted/30 p-3 text-sm">
      {preview.mode == null ? <Notice>Choose the place of supply: it decides whether CGST and SGST or IGST is charged.</Notice> : null}
      <dl className="flex flex-col gap-1.5">
        {row("Total before discount", rupees(t.subtotalPaise))}
        {t.discountPaise ? row("Discount", `− ${rupees(t.discountPaise)}`) : null}
        {row("Taxable value", rupees(t.taxablePaise))}
        {preview.mode === "IGST" ? row("IGST", rupees(t.igstPaise)) : preview.mode === "CGST_SGST" ? (
          <>
            {row("CGST", rupees(t.cgstPaise))}
            {row("SGST", rupees(t.sgstPaise))}
          </>
        ) : null}
        {t.roundOffPaise ? row("Round off", `${t.roundOffPaise < 0 ? "− " : ""}${rupees(Math.abs(t.roundOffPaise))}`) : null}
        {row("Grand total", rupees(t.grandPaise), true)}
      </dl>
      <p className="text-muted-foreground wrap-anywhere">{invoiceWords(t.grandPaise, wordsOnly)}</p>
    </div>
  );
}

/** A short label and value, for the header of a read-only document. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium wrap-anywhere">{children || <span className="text-muted-foreground">-</span>}</dd>
    </div>
  );
}

/**
 * The lines of a read-only document on a phone. The table needs more width than a phone has (quantity, rate and amount ended up off to the
 * right behind a sideways scroll), so below the "md" width each line is a small card and the table is hidden.
 */
export function PhoneLines({ lines }: { lines: { id: string; no: number; description: string; facts: [string, string][] }[] }) {
  return (
    <ul className="flex flex-col divide-y text-sm md:hidden">
      {lines.map((l) => (
        <li key={l.id} className="py-3">
          <p className="wrap-anywhere">
            <span className="text-muted-foreground">{l.no}.</span> {l.description}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            {l.facts.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-medium tabular-nums wrap-anywhere">{v || "-"}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function PartyBlock({ title, p }: { title: string; p: InvoiceParty }) {
  return (
    <div className="min-w-0 rounded-xl border p-3 text-sm">
      <p className="mb-1 text-xs font-semibold text-muted-foreground uppercase">{title}</p>
      <p className="font-semibold wrap-anywhere">{p.name}</p>
      {p.addressLines.map((a, i) => (
        <p key={i} className="wrap-anywhere">
          {a}
        </p>
      ))}
      <p className="wrap-anywhere">{[p.city, p.pincode].filter(Boolean).join(" ")}</p>
      <p>{p.stateName ? `${p.stateName} (${p.stateCode})` : ""}</p>
      <p className="mt-1 wrap-anywhere">
        GST number: {p.gstin || (p.gstRegistered === false ? "Unregistered" : "not entered")}
        {p.pan ? ` · PAN ${p.pan}` : ""}
      </p>
    </div>
  );
}
