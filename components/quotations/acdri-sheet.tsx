import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import type { SheetModel } from "@/lib/quotes/sheet";

/** ACDRI's quotation sheet on screen and on paper (print from the browser, or download the PDF). Built from lib/quotes/sheet.ts. */
export function AcdriSheet({ sheet, notApproved }: { sheet: SheetModel; /** A line printed across the top while the rate or discount is not approved yet (Issue #101); it prints too. */ notApproved?: string | null }) {
  const { org, totals } = sheet;
  const rupees = (p: number | null) => (p == null ? "" : formatINR(p));
  return (
    <article className="mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-4 text-[13px] sm:p-8 leading-snug text-neutral-900 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none" aria-label="Quotation">
      {notApproved ? (
        <p role="status" className="mb-3 rounded border-2 border-red-700 bg-red-50 px-3 py-2 text-center text-sm font-bold uppercase tracking-wide text-red-800 wrap-anywhere print:border-red-700 print:bg-white">
          {notApproved}
        </p>
      ) : null}
      <header className="mb-4 border-b-2 border-neutral-800 pb-3 text-center wrap-anywhere">
        {org.isoLine ? <p className="text-xs text-neutral-600">{org.isoLine}</p> : null}
        {org.orgName ? <h2 className="text-xl font-semibold">{org.orgName}</h2> : null}
        {org.letterhead ? <p className="whitespace-pre-line text-xs text-neutral-600">{org.letterhead}</p> : null}
        {org.website ? <p className="text-xs text-neutral-600">{org.website}</p> : null}
      </header>
      <h3 className="mb-3 text-center text-lg font-semibold tracking-wide">Quotation</h3>
      {/* On a phone the labels take less room and a long address, email or GST number wraps instead of pushing the page wider (issue #41). */}
      <dl className="mb-4 grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-3 gap-y-1 sm:grid-cols-[11rem_minmax(0,1fr)] print:grid-cols-[11rem_minmax(0,1fr)]">
        <Row label="Quotation reference no" value={sheet.refNo} strong />
        <Row label="Date" value={formatDate(sheet.date)} />
        <Row label="HSN/SAC code" value={sheet.sacCode} />
        <Row label="Quotation to" value={sheet.to.name} strong />
        <Row label="Address" value={sheet.to.addressLines.join(", ")} />
        <Row label="GST number" value={sheet.to.gstin} />
        <Row label="Reference email" value={sheet.refEmail} />
        <Row label="Kind attention" value={sheet.kindAttention} />
        <Row label="Contact details" value={sheet.contactDetails} />
        <Row label="Email" value={sheet.contactEmail} />
        {sheet.subject ? <Row label="Subject" value={sheet.subject} /> : null}
      </dl>
      {/* The table keeps its shape and scrolls sideways inside its own box on a phone; the page itself stays put. On paper it is not clipped. */}
      <div className="mb-3 overflow-x-auto print:overflow-visible" tabIndex={0} role="region" aria-label="Quotation lines (scroll sideways on a phone)">
      <table className="w-full min-w-[34rem] border-collapse text-xs print:min-w-0">
        <thead>
          <tr className="bg-neutral-100">
            {["Sr no", "Test details", "Facility used", sheet.heads.rate, sheet.heads.qty, "Value in Rs"].map((h, i) => (
              <th key={h} className={`border border-neutral-700 px-2 py-1.5 font-semibold ${i >= 3 ? "text-right" : "text-left"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.lines.map((l) => (
            <tr key={l.sr} className="h-8 align-top">
              <td className="border border-neutral-700 px-2 py-1">{l.sr}</td>
              <td className="border border-neutral-700 px-2 py-1 whitespace-pre-line">{l.testDetails}</td>
              <td className="border border-neutral-700 px-2 py-1">{l.facility}</td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">
                {rupees(l.ratePaise)}
                {l.ratePaise != null && sheet.heads.mixed ? <span className="block text-[0.65rem] font-normal text-neutral-600">{l.rateUnit}</span> : null}
                {l.ratePaise != null && l.rateTag ? <span className="block text-[0.65rem] font-normal text-neutral-600">({l.rateTag})</span> : null}
              </td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">
                {l.hours ?? ""}
                {l.hours != null && sheet.heads.mixed ? <span className="block text-[0.65rem] font-normal text-neutral-600">{l.qtyUnit}</span> : null}
              </td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">{rupees(l.valuePaise)}</td>
            </tr>
          ))}
          {totals.discountPaise > 0 || sheet.witness ? (
            <tr>
              <td colSpan={5} className="border border-neutral-700 px-2 py-1 text-right">Sub total</td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">{rupees(totals.subtotalPaise)}</td>
            </tr>
          ) : null}
          {totals.discountPaise > 0 ? (
            <tr>
              <td colSpan={5} className="border border-neutral-700 px-2 py-1 text-right">
                Less discount ({[...sheet.discounts.map((d) => d.label), sheet.specialPct != null ? "special discount" : ""].filter(Boolean).join(", ")}) {totals.tickedPct + totals.specialPct}%
              </td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">- {rupees(totals.discountPaise)}</td>
            </tr>
          ) : null}
          {sheet.witness ? (
            <>
              <tr>
                <td colSpan={5} className="border border-neutral-700 px-2 py-1 text-right">{sheet.witness.label}</td>
                <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">{rupees(sheet.witness.paise)}</td>
              </tr>
              <tr>
                <td colSpan={5} className="border border-neutral-700 px-2 py-1 text-right">Taxable value</td>
                <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">{rupees(totals.taxablePaise)}</td>
              </tr>
            </>
          ) : null}
          {sheet.taxLines.map((t) => (
            <tr key={t.label}>
              <td colSpan={5} className="border border-neutral-700 px-2 py-1 text-right">{t.label}</td>
              <td className="border border-neutral-700 px-2 py-1 text-right tabular-nums">{rupees(t.paise)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td colSpan={5} className="border border-neutral-700 px-2 py-1.5 text-right">Total amount in Rs</td>
            <td className="border border-neutral-700 px-2 py-1.5 text-right tabular-nums">{rupees(totals.totalPaise)}</td>
          </tr>
        </tbody>
      </table>
      </div>
      {sheet.rateNote ? <p className="-mt-2 mb-3 text-xs text-neutral-600">{sheet.rateNote}</p> : null}
      <section className="mb-5">
        <h4 className="mb-1 text-xs font-semibold">Terms and conditions</h4>
        <ol className="list-none space-y-0.5 text-xs">
          {sheet.terms.map((t, i) => (
            <li key={i} className="wrap-anywhere">{t}</li>
          ))}
        </ol>
        <p className="mt-1 text-xs text-neutral-600">Valid until {formatDate(sheet.validUntil)}.</p>
      </section>
      <div className="mb-4 grid grid-cols-3 gap-2 pt-6 text-center text-xs sm:gap-4">
        {sheet.signs.map((s) => (
          <div key={s.label} className="min-w-0 wrap-anywhere">
            <div className="flex h-12 items-end justify-center">{s.signature ? <img src={s.signature} alt={`Signature: ${s.name || s.label}`} className="max-h-12 max-w-full" /> : null}</div>
            <div className="border-t border-neutral-700 pt-1 font-medium">{s.name || "\u00a0"}</div>
            <div className="text-neutral-600">{s.label}</div>
          </div>
        ))}
      </div>
      {org.cin || org.registeredOffice ? (
        <footer className="border-t pt-2 text-center text-[11px] text-neutral-600 wrap-anywhere">
          {org.cin ? <p>CIN: {org.cin}</p> : null}
          {org.registeredOffice ? <p>Registered office: {org.registeredOffice}</p> : null}
        </footer>
      ) : null}
    </article>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <>
      <dt className="min-w-0 wrap-anywhere text-neutral-600">{label}</dt>
      <dd className={`min-w-0 wrap-anywhere${strong ? " font-semibold" : ""}`}>{value || "\u00a0"}</dd>
    </>
  );
}
