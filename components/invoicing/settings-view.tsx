"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { importTaxCodesAction, previewTaxCodesAction, saveFacilityCodeAction, saveInvoiceSettingsAction, saveNumberRuleAction, saveTaxCodeAction, searchTaxCodesAction, setTaxCodeActiveAction } from "@/lib/actions/invoicing-settings";
import type { BlobEnv } from "@/lib/files";
import type { InvoicingSettingsData, TaxCodeRowData } from "@/lib/invoicing-data";
import { EINVOICE_MODES, EINVOICE_PROVIDERS } from "@/lib/invoicing/einvoice";
import { COUNTER_RESET_OPTIONS, COUNTER_SCOPE_OPTIONS, MAX_START_NO } from "@/lib/invoicing/number";
import { LIMIT, ROUNDINGS, ROUNDING_LABEL, type InvoiceSettingsInput, type Rounding } from "@/lib/invoicing/settings";
import { MAX_TAX_IMPORT_BYTES, TAX_IMPORT_TOO_BIG, type ImportPreview, type ImportSummary } from "@/lib/invoicing/tax-codes";
import { COUNTER_RESET_LABEL, COUNTER_SCOPE_LABEL } from "@/lib/quotes/number";
import { cn } from "@/lib/utils";
import { typedNumber } from "@/lib/quotes/strict-number";

const TABS = [
  ["institute", "Institute and bank"],
  ["numbers", "Numbers"],
  ["printing", "GST and printing"],
  ["codes", "HSN / SAC list"],
  ["reminders", "Reminders"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Settings > Invoicing. One settings form is shared by the tabs (it saves everything on the tabs); numbers and the HSN / SAC list save by themselves. */
export function InvoicingSettingsView({ data, uploadEnv }: { data: InvoicingSettingsData; uploadEnv: BlobEnv }) {
  const [tab, setTab] = useState<Tab>("institute");
  const [s, setS] = useState<InvoiceSettingsInput>(data.settings);
  const [rates, setRates] = useState(data.settings.gstRates.join(", "));
  return (
    <div className="flex flex-col gap-4">
      {data.notice ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{data.notice}</p> : null}
      <div role="tablist" aria-label="Invoicing settings" className="flex flex-wrap gap-1.5">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn("rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors", tab === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "institute" ? <Institute data={data} s={s} setS={setS} rates={rates} uploadEnv={uploadEnv} /> : null}
      {tab === "numbers" ? <Numbers data={data} s={s} setS={setS} rates={rates} /> : null}
      {tab === "printing" ? <Printing data={data} s={s} setS={setS} rates={rates} setRates={setRates} /> : null}
      {tab === "codes" ? <Codes data={data} /> : null}
      {tab === "reminders" ? <Reminders s={s} setS={setS} rates={rates} /> : null}
    </div>
  );
}

type SetS = (s: InvoiceSettingsInput) => void;

/** The rates as typed ("0, 5, 12, 18, 28") as numbers; a piece that is not a number is kept as NaN so the check says so. */
function parseRates(text: string): number[] {
  return text
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((x) => typedNumber(x, 2));
}

function SaveSettings({ s, rates, label = "Save" }: { s: InvoiceSettingsInput; rates: string; label?: string }) {
  const { pending, run } = useAct();
  return (
    <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => saveInvoiceSettingsAction({ ...s, gstRates: parseRates(rates) }), "Saved.")}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

function PictureField({ label, hint, fileId, onChange, uploadEnv, id }: { label: string; hint: string; fileId: string | null; onChange: (id: string | null) => void; uploadEnv: BlobEnv; id: string }) {
  return (
    <div className="text-sm">
      <p className="mb-1 font-medium">{label}</p>
      {fileId ? (
        <p className="mb-2">
          <a className="text-primary underline" href={`/api/files/${fileId}`} target="_blank" rel="noreferrer">
            Picture uploaded
          </a>{" "}
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            Remove
          </Button>
        </p>
      ) : (
        <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => onChange(f[0]?.id ?? null)} id={id} hint="PNG or JPG" />
      )}
      <p className="mt-1 text-muted-foreground">{hint}</p>
    </div>
  );
}

// ---- Institute and bank -----------------------------------------------------------------------------------------------------------------------

function Institute({ data, s, setS, rates, uploadEnv }: { data: InvoicingSettingsData; s: InvoiceSettingsInput; setS: SetS; rates: string; uploadEnv: BlobEnv }) {
  const i = data.institute;
  const row = (label: string, v: string) => (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words text-base">{v || <span className="text-muted-foreground">Not set</span>}</dd>
    </div>
  );
  return (
    <>
      <Panel title="Already set elsewhere">
        <p className="mb-3 text-sm text-muted-foreground">These are used on every document. Change them where they live: the name, address, phone, e-mail and GSTIN in Settings &gt; General, the state, GST rate and credit days in Settings &gt; Quotations.</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          {row("Institute name", i.orgName)}
          {row("Address", i.orgAddress)}
          {row("GSTIN", i.orgGstin)}
          {row("Home state", i.homeStateName ? `${i.homeStateName} (${i.homeStateCode})` : i.homeStateCode)}
          {row("CIN", i.quoteCin)}
          {row("Phone", i.orgPhone)}
          {row("E-mail", i.orgEmail)}
          {row("Usual GST rate and credit days", `${i.gstPct}% and ${i.defaultCreditDays} days`)}
        </dl>
      </Panel>
      <Panel title="PAN and bank account">
        <p className="mb-3 text-sm text-muted-foreground">Printed on every tax invoice. Type the real details here; nothing is filled in for you.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="PAN">
            <Input value={s.pan} maxLength={LIMIT.pan} onChange={(e) => setS({ ...s, pan: e.target.value.toUpperCase() })} />
          </Labelled>
          <Labelled label="Account name">
            <Input value={s.bankAccountName} maxLength={LIMIT.bankField} onChange={(e) => setS({ ...s, bankAccountName: e.target.value })} />
          </Labelled>
          <Labelled label="Bank">
            <Input value={s.bankName} maxLength={LIMIT.bankField} onChange={(e) => setS({ ...s, bankName: e.target.value })} />
          </Labelled>
          <Labelled label="Branch">
            <Input value={s.bankBranch} maxLength={LIMIT.bankField} onChange={(e) => setS({ ...s, bankBranch: e.target.value })} />
          </Labelled>
          <Labelled label="Account number">
            <Input inputMode="numeric" value={s.bankAccountNo} maxLength={LIMIT.bankAccountNo} onChange={(e) => setS({ ...s, bankAccountNo: e.target.value })} />
          </Labelled>
          <Labelled label="IFSC code">
            <Input value={s.bankIfsc} maxLength={LIMIT.bankIfsc} onChange={(e) => setS({ ...s, bankIfsc: e.target.value.toUpperCase() })} />
          </Labelled>
        </div>
        <SaveSettings s={s} rates={rates} />
      </Panel>
      <Panel title="Logo, seal, signature and footer">
        <div className="grid gap-4 sm:grid-cols-2">
          <PictureField label="Logo" hint="Printed at the top left of every document, next to the institute name." fileId={s.logoFileId} onChange={(id) => setS({ ...s, logoFileId: id })} uploadEnv={uploadEnv} id="inv-logo" />
          <PictureField label="Seal picture" hint="Printed at the bottom of the invoice." fileId={s.sealFileId} onChange={(id) => setS({ ...s, sealFileId: id })} uploadEnv={uploadEnv} id="inv-seal" />
          <PictureField label="Signature picture" hint="Printed above the signatory line until a digital signature is used." fileId={s.signatureFileId} onChange={(id) => setS({ ...s, signatureFileId: id })} uploadEnv={uploadEnv} id="inv-signature" />
          <Labelled label="Line under the signature">
            <Input value={s.signatoryLabel} maxLength={LIMIT.signatoryLabel} onChange={(e) => setS({ ...s, signatoryLabel: e.target.value })} />
          </Labelled>
          <Labelled label="Footer line" hint="Printed at the very bottom of every page. Leave empty for none.">
            <Input value={s.footerLine} maxLength={LIMIT.footerLine} onChange={(e) => setS({ ...s, footerLine: e.target.value })} />
          </Labelled>
        </div>
        <SaveSettings s={s} rates={rates} />
      </Panel>
    </>
  );
}

// ---- Numbers ------------------------------------------------------------------------------------------------------------------------------

function RuleCard({ rule }: { rule: InvoicingSettingsData["rules"][number] }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ prefix: rule.prefix, pattern: rule.pattern, scope: rule.scope, reset: rule.reset, startNo: String(rule.startNo) });
  return (
    <Panel title={`${rule.label} number`}>
      {rule.notice ? <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{rule.notice}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Pattern" hint={`Pieces you can use: {prefix} {dept} {mm} {yy} {fy} {fy4} and one running number {seq} {seq3} {seq4} {seq5}. For example ${rule.example}`}>
          <Input value={v.pattern} maxLength={80} onChange={(e) => setV({ ...v, pattern: e.target.value })} />
        </Labelled>
        <Labelled label="Prefix" hint="Only needed when the pattern uses {prefix}.">
          <Input value={v.prefix} maxLength={30} onChange={(e) => setV({ ...v, prefix: e.target.value })} />
        </Labelled>
        <Labelled label="How the running number counts">
          <select className={selectCls} value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value })}>
            <option value="">Choose...</option>
            {COUNTER_SCOPE_OPTIONS.map((x) => (
              <option key={x} value={x}>
                {COUNTER_SCOPE_LABEL[x]}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="When the running number starts again">
          <select className={selectCls} value={v.reset} onChange={(e) => setV({ ...v, reset: e.target.value })}>
            <option value="">Choose...</option>
            {COUNTER_RESET_OPTIONS.map((x) => (
              <option key={x} value={x}>
                {COUNTER_RESET_LABEL[x]}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="First number" hint="The running number the first document gets, and each time it starts again.">
          <Input type="number" min={1} max={MAX_START_NO} value={v.startNo} onChange={(e) => setV({ ...v, startNo: e.target.value })} />
        </Labelled>
      </div>
      <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => saveNumberRuleAction(rule.kind, { ...v, startNo: typedNumber(v.startNo) }), "Saved.")}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </Panel>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function Numbers({ data, s, setS, rates }: { data: InvoicingSettingsData; s: InvoiceSettingsInput; setS: SetS; rates: string }) {
  return (
    <>
      <Panel title="Financial year">
        <p className="mb-3 text-sm text-muted-foreground">A number that starts again every financial year starts again on the 1st of this month. A year that starts in January is called by the calendar year; any other month, by both years (2026-27).</p>
        <Labelled label="The financial year starts in">
          <select className={selectCls} value={s.fyStartMonth} onChange={(e) => setS({ ...s, fyStartMonth: Number(e.target.value) })}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
                {i === 3 ? " (usual in India)" : ""}
              </option>
            ))}
          </select>
        </Labelled>
        <SaveSettings s={s} rates={rates} />
      </Panel>
      <p className="text-sm text-muted-foreground">
        Nothing is numbered until a pattern, how the running number counts and when it starts again are set here. A number is never used twice, even when a document is cancelled. A usual choice is a separate running number for each department that starts again every April, but that is for Accounts to decide.
      </p>
      {data.rules.map((r) => (
        <RuleCard key={`${r.kind}-${r.pattern}-${r.scope}-${r.reset}-${r.startNo}-${r.prefix}`} rule={r} />
      ))}
    </>
  );
}

// ---- GST and printing ---------------------------------------------------------------------------------------------------------------------

function Toggle({ checked, onChange, title, children }: { checked: boolean; onChange: (v: boolean) => void; title: string; children?: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{title}</strong> {children}
      </span>
    </label>
  );
}

function Printing({ data, s, setS, rates, setRates }: { data: InvoicingSettingsData; s: InvoiceSettingsInput; setS: SetS; rates: string; setRates: (v: string) => void }) {
  const setCopy = (i: number, v: string) => setS({ ...s, copies: s.copies.map((c, n) => (n === i ? v : c)) });
  return (
    <>
      <Panel title="GST and totals">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="GST rates offered on a line" hint={`Separate with commas. The usual rate is ${data.institute.gstPct}% (Settings > Quotations).`}>
            <Input value={rates} onChange={(e) => setRates(e.target.value)} />
          </Labelled>
          <Labelled label="Rounding of the grand total">
            <select className={selectCls} value={s.rounding} onChange={(e) => setS({ ...s, rounding: e.target.value as Rounding })}>
              {ROUNDINGS.map((r) => (
                <option key={r} value={r}>
                  {ROUNDING_LABEL[r]}
                </option>
              ))}
            </select>
          </Labelled>
        </div>
        <div className="mt-4 flex flex-col gap-3">
          <Toggle checked={s.wordsOnly} onChange={(v) => setS({ ...s, wordsOnly: v })} title="Write “Only” after the amount in words." />
          <Toggle checked={s.showPlaceOfSupply} onChange={(v) => setS({ ...s, showPlaceOfSupply: v })} title="Print the place of supply." />
          <Toggle checked={s.showEway} onChange={(v) => setS({ ...s, showEway: v })} title="Print the e-way bill number and date." />
          <Toggle checked={s.showTransport} onChange={(v) => setS({ ...s, showTransport: v })} title="Print the transport mode." />
          <Toggle checked={s.showTaxSummary} onChange={(v) => setS({ ...s, showTaxSummary: v })} title="Print the GST tax summary table (amount, rate and tax by HSN/SAC) under the lines. ACDRI's own invoice does not have it." />
          <Toggle checked={s.paymentReceipts} onChange={(v) => setS({ ...s, paymentReceipts: v })} title="Offer a printable receipt for every payment received." />
        </div>
        <SaveSettings s={s} rates={rates} />
      </Panel>
      <Panel title="E-invoice details">
        <p className="mb-3 text-sm text-muted-foreground">
          ERPOne does not talk to the e-invoice portal. Until a provider is connected, Accounts gets the IRN there and types it in under the invoice. The QR code, the acknowledgement lines and the IRN barcode print only once they are typed in, and never for a customer without a GSTIN.
        </p>
        <Labelled label="How the details are entered">
          <select className={selectCls} value={s.einvoiceMode} onChange={(e) => setS({ ...s, einvoiceMode: e.target.value })}>
            {EINVOICE_MODES.map((m) => (
              <option key={m} value={m}>
                {EINVOICE_PROVIDERS[m].label}
              </option>
            ))}
          </select>
        </Labelled>
        <SaveSettings s={s} rates={rates} />
      </Panel>
      <Panel title="Copies">
        <p className="mb-3 text-sm text-muted-foreground">Each name here prints one copy of the invoice, labelled at the top right, in this order. Up to {LIMIT.copies}.</p>
        <ul className="flex flex-col gap-2">
          {s.copies.map((c, i) => (
            <li key={i} className="flex items-center gap-2">
              <Input value={c} maxLength={LIMIT.copyLabel} aria-label={`Copy ${i + 1}`} onChange={(e) => setCopy(i, e.target.value)} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove copy ${i + 1}`} disabled={s.copies.length <= 1} onClick={() => setS({ ...s, copies: s.copies.filter((_, n) => n !== i) })}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        {s.copies.length < LIMIT.copies ? (
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setS({ ...s, copies: [...s.copies, ""] })}>
            <Plus className="size-4" aria-hidden /> Add a copy
          </Button>
        ) : null}
        <SaveSettings s={s} rates={rates} />
      </Panel>
      <Panel title="Texts printed on the documents">
        <p className="mb-3 text-sm text-muted-foreground">Each text is empty until you write it, and a text that is empty does not print. Quoted rates are before tax: the tax is added on top.</p>
        <div className="grid gap-4">
          <Labelled label="Payment terms (starting text)" hint="Each invoice can change it.">
            <textarea className={textareaCls} value={s.defaultPaymentTerms} maxLength={LIMIT.terms} onChange={(e) => setS({ ...s, defaultPaymentTerms: e.target.value })} />
          </Labelled>
          <Labelled label="Delivery terms (starting text)">
            <textarea className={textareaCls} value={s.defaultDeliveryTerms} maxLength={LIMIT.terms} onChange={(e) => setS({ ...s, defaultDeliveryTerms: e.target.value })} />
          </Labelled>
          <Labelled label="Notes (starting text)">
            <textarea className={textareaCls} value={s.defaultNotes} maxLength={LIMIT.notes} onChange={(e) => setS({ ...s, defaultNotes: e.target.value })} />
          </Labelled>
          <Labelled label="Line about taxes under the totals">
            <Input value={s.taxNote} maxLength={LIMIT.taxNote} onChange={(e) => setS({ ...s, taxNote: e.target.value })} />
          </Labelled>
          <Labelled label="Declaration on the invoice">
            <textarea className={cn(textareaCls, "min-h-28")} value={s.declarationText} maxLength={LIMIT.declaration} onChange={(e) => setS({ ...s, declarationText: e.target.value })} />
          </Labelled>
          <Labelled label="Certificate text on the sales order">
            <textarea className={cn(textareaCls, "min-h-28")} value={s.certificateText} maxLength={LIMIT.certificate} onChange={(e) => setS({ ...s, certificateText: e.target.value })} />
          </Labelled>
          <Labelled label="Computer-generated line">
            <Input value={s.computerGeneratedText} maxLength={LIMIT.computerGenerated} onChange={(e) => setS({ ...s, computerGeneratedText: e.target.value })} />
          </Labelled>
        </div>
        <SaveSettings s={s} rates={rates} />
      </Panel>
    </>
  );
}

// ---- Reminders ----------------------------------------------------------------------------------------------------------------------------

function Reminders({ s, setS, rates }: { s: InvoiceSettingsInput; setS: SetS; rates: string }) {
  return (
    <Panel title="Due-date reminders">
      <p className="mb-3 text-sm text-muted-foreground">Finance gets a notice in the bell before an invoice is due and again while it stays unpaid. Reminders are never sent to the customer from here.</p>
      <Toggle checked={s.remindersOn} onChange={(v) => setS({ ...s, remindersOn: v })} title="Send reminders." />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Labelled label="Days before the due date" hint="0 means only on the due date.">
          <Input type="number" min={0} max={LIMIT.remindDaysBefore} value={s.remindDaysBefore} onChange={(e) => setS({ ...s, remindDaysBefore: Math.floor(Number(e.target.value)) })} />
        </Labelled>
        <Labelled label="Repeat every (days) while overdue">
          <Input type="number" min={1} max={LIMIT.remindEveryDays} value={s.remindEveryDays} onChange={(e) => setS({ ...s, remindEveryDays: Math.floor(Number(e.target.value)) })} />
        </Labelled>
      </div>
      <SaveSettings s={s} rates={rates} />
    </Panel>
  );
}

// ---- HSN / SAC list -----------------------------------------------------------------------------------------------------------------------

interface CodeForm {
  id?: number;
  deptCode: string;
  name: string;
  code: string;
  uom: string;
  gstRate: string;
  isActive: boolean;
}
const emptyCode: CodeForm = { deptCode: "", name: "", code: "", uom: "", gstRate: "", isActive: true };

function ImportBox() {
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<(ImportSummary & { sheet: string }) | null>(null);
  const formOf = () => {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      toast.error("Please choose the Excel file first.");
      return null;
    }
    if (file.size > MAX_TAX_IMPORT_BYTES) {
      toast.error(TAX_IMPORT_TOO_BIG);
      return null;
    }
    const form = new FormData();
    form.set("file", file);
    return form;
  };
  const read = () => {
    const form = formOf();
    if (!form) return;
    start(async () => {
      const r = await previewTaxCodesAction(form);
      if (!r.ok) return void toast.error(r.message);
      setResult(null);
      setPreview(r.data);
      // What is new or changed is ticked to begin with; what is already there as it is, is not.
      setPicked(new Set(r.data.groups.flatMap((g) => g.items.filter((i) => i.state !== "SAME").map((i) => i.rowNo))));
    });
  };
  const doImport = () => {
    const form = formOf();
    if (!form) return;
    form.set("rows", JSON.stringify([...picked]));
    start(async () => {
      const r = await importTaxCodesAction(form);
      if (!r.ok) return void toast.error(r.message);
      setResult(r.data);
      setPreview(null);
      setPicked(new Set());
      toast.success("Imported.");
    });
  };
  const toggle = (rowNos: number[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const n of rowNos) if (on) next.add(n);
      else next.delete(n);
      return next;
    });
  const shown = preview ? preview.groups.reduce((n, g) => n + g.items.length, 0) : 0;
  return (
    <Panel title="Import from an Excel sheet">
      <p className="mb-3 text-sm text-muted-foreground">
        Use a sheet with a heading row that has an item description and a tariff (HSN / SAC) code; an item number, a group (the department code) and a unit are used when the sheet has them. Only service rows (a code starting with 99) are shown, by
        department: tick the ones to keep. Goods and rows without a code are never offered. The sheet has no GST rate, so rates are typed in the list afterwards. Importing the same rows again changes nothing, and never changes a rate you typed.
      </p>
      <Labelled label="Excel file (.xlsx, up to 900 KB)">
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx"
          className="text-base"
          onChange={() => {
            setPreview(null);
            setResult(null);
          }}
        />
      </Labelled>
      <Button type="button" className="mt-4" disabled={pending} onClick={read}>
        {pending && !preview ? "Reading…" : "Read the file"}
      </Button>
      {preview ? (
        <div className="mt-4 flex flex-col gap-4">
          <p className="text-sm" role="status">
            Read the sheet “{preview.sheet}”: {preview.rowsRead} rows. {shown} service rows to choose from; {preview.skipped} rows left out (goods, no code or no description).
            {preview.repeated ? ` ${preview.repeated} ${preview.repeated === 1 ? "row repeats an earlier row" : "rows repeat earlier rows"} (same code and description) and ${preview.repeated === 1 ? "is" : "are"} not shown again.` : ""} Nothing is saved yet.
          </p>
          {preview.groups.map((g) => {
            const all = g.items.map((i) => i.rowNo);
            const on = all.filter((n) => picked.has(n)).length;
            return (
              <fieldset key={g.deptCode || "any"} className="rounded-xl border p-3">
                <legend className="px-1 text-sm font-medium">
                  {g.deptCode ? `${g.deptName} (${g.deptCode})` : "Group is not a department here (kept for any department)"} · {on} of {all.length} ticked
                </legend>
                <div className="mb-2 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => toggle(all, true)}>
                    Tick all
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => toggle(all, false)}>
                    Tick none
                  </Button>
                </div>
                <ul className="flex flex-col divide-y">
                  {g.items.map((i) => (
                    <li key={i.rowNo}>
                      <label className="flex items-start gap-3 py-2 text-sm">
                        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={picked.has(i.rowNo)} onChange={(e) => toggle([i.rowNo], e.target.checked)} />
                        <span className="min-w-0 flex-1 break-words">
                          {i.name}
                          <span className="block text-muted-foreground">
                            Code {i.code}
                            {i.uom ? ` · ${i.uom}` : ""}
                            {i.itemNo ? ` · item ${i.itemNo}` : ""}
                          </span>
                        </span>
                        <Tag>{i.state === "NEW" ? "new" : i.state === "CHANGED" ? "changed" : "already there"}</Tag>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            );
          })}
          {!shown ? <p className="text-sm text-muted-foreground">This sheet has no service rows (a code starting with 99), so there is nothing to import.</p> : null}
          {preview.skippedSample.length ? (
            <p className="text-sm text-muted-foreground">Examples of rows left out: {preview.skippedSample.map(([n, why]) => `row ${n} (${why})`).join("; ")}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending || !picked.size} onClick={doImport}>
              {pending ? "Importing…" : `Import the ${picked.size} ticked row${picked.size === 1 ? "" : "s"}`}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setPreview(null)}>
              Start again
            </Button>
          </div>
        </div>
      ) : null}
      {result ? (
        <div className="mt-4 rounded-xl border bg-muted/40 p-3 text-sm" role="status">
          <p className="font-medium">
            Imported from the sheet “{result.sheet}”: {result.rowsRead} ticked rows.
          </p>
          <ul className="mt-1 list-disc pl-5">
            <li>{result.added} new</li>
            <li>{result.updated} changed</li>
            <li>{result.unchanged} already the same</li>
            {result.skipped ? <li>{result.skipped} left out</li> : null}
            {result.unknownGroups ? <li>{result.unknownGroups} have a group that is not a department here (kept for any department)</li> : null}
          </ul>
        </div>
      ) : null}
    </Panel>
  );
}

function FacilityCodes({ data }: { data: InvoicingSettingsData }) {
  const { pending, run } = useAct();
  const [dept, setDept] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const shown = data.facilities.filter((f) => f.isActive && (!dept || f.deptCode === dept));
  const codeOf = (f: (typeof data.facilities)[number]) => typed[f.id] ?? f.code;
  return (
    <Panel title="HSN / SAC code of each facility">
      <p className="mb-3 text-sm text-muted-foreground">
        A sales order made from a quotation gives each line the code of the facility it used. A facility with no code here never takes the usual one: its code is typed on the quotation&apos;s line, and an order or invoice waits until every line has a code. The code must be one from the HSN / SAC list on this tab.
      </p>
      <select className={cn(selectCls, "mb-3 sm:max-w-xs")} value={dept} aria-label="Department" onChange={(e) => setDept(e.target.value)}>
        <option value="">All departments</option>
        {data.depts.map((d) => (
          <option key={d.code} value={d.code}>
            {d.name}
          </option>
        ))}
      </select>
      {shown.length ? (
        <ul className="flex flex-col gap-2">
          {shown.map((f) => (
            <li key={f.id} className="grid items-center gap-2 sm:grid-cols-[1fr_12rem_auto]">
              <span className="min-w-0 break-words text-sm">
                {f.name} <span className="text-muted-foreground">({f.deptCode})</span>
              </span>
              <Input value={codeOf(f)} maxLength={20} aria-label={`SAC code of ${f.name}`} placeholder="No code yet" onChange={(e) => setTyped({ ...typed, [f.id]: e.target.value })} />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending || codeOf(f) === f.code}
                onClick={() => run(() => saveFacilityCodeAction(f.id, codeOf(f)), "Saved.")}
              >
                Save
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No facility on the rate card yet. Facilities are added in Settings &gt; Quotations.</p>
      )}
    </Panel>
  );
}

function Codes({ data }: { data: InvoicingSettingsData }) {
  const { pending, run } = useAct();
  const [rows, setRows] = useState<TaxCodeRowData[]>(data.taxCodes.rows);
  const [total, setTotal] = useState(data.taxCodes.total);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [noRate, setNoRate] = useState(false);
  const [offset, setOffset] = useState(0);
  const [busy, startSearch] = useTransition();
  const [edit, setEdit] = useState<CodeForm | null>(null);
  const search = (nextOffset: number, f = { q, dept, noRate }) =>
    startSearch(async () => {
      const r = await searchTaxCodesAction({ q: f.q, deptCode: f.dept, noRate: f.noRate, offset: nextOffset });
      if (!r.ok) return void toast.error(r.message);
      setRows(r.data.rows);
      setTotal(r.data.total);
      setOffset(nextOffset);
    });
  const deptName = (c: string) => (c ? (data.depts.find((d) => d.code === c)?.name ?? c) : "Any department");
  return (
    <>
      <FacilityCodes data={data} />
      <Panel
        title="HSN / SAC list"
        action={
          <Button type="button" size="sm" onClick={() => setEdit({ ...emptyCode })}>
            <Plus className="size-4" aria-hidden /> Add an item
          </Button>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          {data.taxCodes.total} items, {data.taxCodes.noRate} without a GST rate yet. An item is switched off, never deleted, so old documents keep what they printed.
        </p>
        <form
          className="mb-3 grid gap-3 sm:grid-cols-[1fr_auto_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            search(0);
          }}
        >
          <Input value={q} maxLength={100} placeholder="Search by name, code or item number" aria-label="Search the list" onChange={(e) => setQ(e.target.value)} />
          <select className={selectCls} value={dept} aria-label="Department" onChange={(e) => setDept(e.target.value)}>
            <option value="">All departments</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={noRate} onChange={(e) => setNoRate(e.target.checked)} /> No rate yet
          </label>
          <Button type="submit" variant="outline" disabled={busy}>
            {busy ? "Searching…" : "Search"}
          </Button>
        </form>
        {rows.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="break-words font-medium [overflow-wrap:anywhere]">{r.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {deptName(r.deptCode)} · Code {r.code || "not set"} · {r.uom || "no unit"} · GST {r.gstRate ? `${Number(r.gstRate)}%` : "not set"}
                  </p>
                </div>
                {!r.isActive ? <Tag tone="closed">Switched off</Tag> : null}
                <Button type="button" variant="outline" size="sm" onClick={() => setEdit({ id: r.id, deptCode: r.deptCode, name: r.name, code: r.code, uom: r.uom, gstRate: r.gstRate ? String(Number(r.gstRate)) : "", isActive: r.isActive })}>
                  Change
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setTaxCodeActiveAction(r.id, !r.isActive), r.isActive ? "Switched off." : "Switched on.", () => search(offset))}>
                  {r.isActive ? "Switch off" : "Switch on"}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border p-4 text-sm text-muted-foreground">No items yet. Add one, or import a sheet below.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            {total ? `${offset + 1} to ${Math.min(offset + rows.length, total)} of ${total}` : "0 items"}
          </span>
          <Button type="button" variant="outline" size="sm" disabled={busy || offset === 0} onClick={() => search(Math.max(0, offset - 50))}>
            Earlier
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy || offset + rows.length >= total} onClick={() => search(offset + 50)}>
            Later
          </Button>
        </div>
      </Panel>
      <ImportBox />
      {edit ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && setEdit(null)}
          title={edit.id != null ? "Change the item" : "Add an item"}
          pending={pending}
          onSubmit={() => run(() => saveTaxCodeAction(edit), "Saved.", () => { setEdit(null); search(offset); })}
        >
          <Labelled label="Name">
            <Input value={edit.name} maxLength={LIMIT.taxName} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </Labelled>
          <Labelled label="Department">
            <select className={selectCls} value={edit.deptCode} onChange={(e) => setEdit({ ...edit, deptCode: e.target.value })}>
              <option value="">Any department</option>
              {data.depts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Labelled>
          <div className="grid gap-4 sm:grid-cols-3">
            <Labelled label="HSN / SAC code">
              <Input value={edit.code} maxLength={LIMIT.taxCode} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Labelled>
            <Labelled label="Unit">
              <Input value={edit.uom} maxLength={LIMIT.taxUom} onChange={(e) => setEdit({ ...edit, uom: e.target.value })} />
            </Labelled>
            <Labelled label="GST rate (%)">
              <Input inputMode="decimal" value={edit.gstRate} maxLength={6} onChange={(e) => setEdit({ ...edit, gstRate: e.target.value })} />
            </Labelled>
          </div>
        </FormDialog>
      ) : null}
    </>
  );
}
