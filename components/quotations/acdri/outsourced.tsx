"use client";

import { Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Labelled, Panel, selectCls } from "@/components/quotations/ui";
import { formatINR } from "@/lib/pricing";
import { afterDiscount, outsourcedPrice, type AddKind } from "@/lib/quotes/outsourced";
import type { FeasibilityPart } from "@/db/crm-outsource-writer";
import type { ApprovedPcs } from "@/db/quote-pcs-read";
import { PartsList } from "@/components/common/parts-list";

/** Feasible with vendor help: one quotation carries the lab's parts (facility rates) and the vendor's parts (approved PCS plus ACDRI's amount). A reminder, never a block. */
export function PartsPanel({ parts, inHouseLines, vendorLines }: { parts: FeasibilityPart[]; inHouseLines: number; vendorLines: number }) {
  if (!parts.length) return null;
  const missing = [
    parts.some((p) => !p.withVendor) && !inHouseLines ? "There is no line for the in-house parts yet." : "",
    parts.some((p) => p.withVendor) && !vendorLines ? "There is no line for the vendor's parts yet. They are added from the approved price comparison (PCS)." : "",
  ].filter(Boolean);
  return (
    <Panel title="What this quotation covers" icon={Truck}>
      <p className="mb-2 text-sm text-muted-foreground">From the feasibility form. In-house parts are priced from the facility list, the vendor&apos;s parts from the approved PCS. Both go on this one quotation.</p>
      <PartsList parts={parts} />
      {missing.length ? (
        <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {missing.join(" ")}
        </p>
      ) : null}
    </Panel>
  );
}

/** Outsourced work of this enquiry whose price comparison (PCS) is approved: each one can be put on the quotation once. */
export function OutsourcedPanel({ items, used, onAdd }: { items: ApprovedPcs[]; used: readonly string[]; onAdd: (p: ApprovedPcs) => void }) {
  if (!items.length) return null;
  return (
    <Panel title="Outsourced work with an approved price" icon={Truck}>
      <p className="mb-3 text-sm text-muted-foreground">The vendor&apos;s price is approved in Purchase. Add it as a line, then add ACDRI&apos;s amount. The customer sees only the total: the vendor&apos;s name and price never print.</p>
      <ul className="flex flex-col gap-2">
        {items.map((p) => (
          <li key={p.pcsId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0">
              <p className="font-medium wrap-anywhere">{p.title}</p>
              <p className="text-sm text-muted-foreground wrap-anywhere">
                PCS {p.pcsNo} · {p.vendorName} · vendor&apos;s price {formatINR(p.vendorPaise)} before GST
              </p>
            </div>
            {used.includes(p.pcsId) ? (
              <span className="text-sm text-muted-foreground">On this quotation</span>
            ) : (
              <Button type="button" variant="outline" onClick={() => onAdd(p)} aria-label={`Add ${p.title} to the quotation`}>
                <Plus aria-hidden /> Add to the quotation
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The price of one outsourced line: the vendor's price (read only) and what ACDRI adds, in rupees or percent. */
export function OutsourcedPrice({ index, vendorPaise, from, addKind, addText, discountPct, onChange }: { index: number; vendorPaise: number; /** "PCS no, vendor" when known. */ from: string; addKind: AddKind; addText: string; /** The quotation's discounts together, in percent. */ discountPct: number; onChange: (patch: { addKind?: AddKind; addText?: string }) => void }) {
  const price = outsourcedPrice(vendorPaise, addKind, addText);
  return (
    <div className="mt-3 rounded-lg border bg-muted/40 p-3">
      <p className="mb-2 text-sm text-muted-foreground wrap-anywhere">Outsourced work{from ? ` (${from})` : ""}. Only you and other ACDRI staff see this box.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5 text-base font-medium">
          <span>Vendor&apos;s price, before GST</span>
          <span className="flex h-11 items-center rounded-xl bg-secondary px-3.5 tabular-nums">{formatINR(vendorPaise)}</span>
        </div>
        <Labelled label="ACDRI adds">
          <Input inputMode="decimal" value={addText} maxLength={15} aria-invalid={price == null} onChange={(e) => onChange({ addText: e.target.value })} aria-label={`What ACDRI adds on line ${index + 1}`} />
        </Labelled>
        <Labelled label="In">
          <select className={selectCls} value={addKind} onChange={(e) => onChange({ addKind: e.target.value as AddKind })} aria-label={`Rupees or percent on line ${index + 1}`}>
            <option value="RS">Rupees</option>
            <option value="PCT">Percent of the vendor&apos;s price</option>
          </select>
        </Labelled>
      </div>
      {price == null ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Please write what ACDRI adds in digits, for example 1500 or 12.5. No letters or signs.
        </p>
      ) : afterDiscount(price, discountPct) < vendorPaise ? (
        <p className="mt-2 text-sm font-medium text-amber-800">After the discounts this comes to {formatINR(afterDiscount(price, discountPct))}, less than the vendor&apos;s price. It will need approval before the quotation is sent.</p>
      ) : !addText.trim() ? (
        <p className="mt-2 text-sm text-amber-800">Nothing is added yet: the price is the vendor&apos;s own.</p>
      ) : null}
    </div>
  );
}
