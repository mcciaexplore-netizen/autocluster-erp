"use client";

import { AlertTriangle, FileText, Flag, Loader2, Paperclip, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { CustomerHistoryButton } from "@/components/quotations/acdri/customer-history";
import { LINE_INPUT, LineCell, LineNotes, LineRow, LineTable, LineValue } from "@/components/quotations/acdri/line-cells";
import { AcdriAdds, OutsourcedNotes, OutsourcedPanel, PartsPanel } from "@/components/quotations/acdri/outsourced";
import { WitnessPanel } from "@/components/quotations/acdri/witness-panel";
import { createQuotationAction, reviseQuotationAction, updateQuotationAction } from "@/lib/actions/quotes-acdri";
import { addDaysIso } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { CODE_NEEDED, CODE_WRONG, codeOfLine, readCode, startingCode } from "@/lib/quotes/line-codes";
import { cn } from "@/lib/utils";
import { RATE_KIND_LABEL, hasAnyListRate, listRateFor, missingKindRateProblem } from "@/lib/quotes/rate-kind";
import { DEFAULT_QUOTE_UNIT, hoursTimesSamples, QUOTE_UNIT_CODES, QUOTE_UNITS, unitOf } from "@/lib/quotes/units";
import { OUTSOURCED_FACILITY, outsourcedPrice, type AddKind, untouchedLine } from "@/lib/quotes/outsourced";
import { combinedTickedPct, lineValuePaise, paiseToRupees, rupeesToPaise, sheetTotals } from "@/lib/quotes/lines";
import { parsePercentStrict, percentProblem, quantityProblem, strictDecimal, typedNumber } from "@/lib/quotes/strict-number";
import { quoteTaxMode, taxLines, taxStateProblem } from "@/lib/quotes/tax";
import { witnessRowLabel, type WitnessTerms } from "@/lib/quotes/witness";
import { authorisedRate, certificateProblem, certificateWarning, DISCOUNT_KINDS, isBelow, isDeviation, sameFacility, type Authorised } from "@/lib/quotes/rates";
import { fillTerms, templateFor } from "@/lib/quotes/terms";
import type { BuilderData } from "@/lib/quotes-data";
import type { RevisionKind } from "@/db/quote-acdri-writer";
import type { ApprovedPcs } from "@/db/quote-pcs-read";

/** A file that was uploaded and will be kept with the revision, with a way to take it off again. */
function AttachedFile({ file, onRemove }: { file: { id: string; name: string }; onRemove: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <Paperclip className="size-4 shrink-0 text-emerald-700" aria-hidden />
      <span className="min-w-0 truncate font-medium">{file.name}</span>
      <span className="text-emerald-700">attached</span>
      <button type="button" className="ml-auto text-primary underline" onClick={onRemove}>
        Remove
      </button>
    </p>
  );
}

interface FormLine {
  key: number;
  testDetails: string;
  facility: string;
  rate: string;
  /** The quantity in the line's unit (for hours x samples, the hours). */
  hours: string;
  /** Hours x samples only. */
  samples: string;
  /** The unit of a facility that is not on the list (a list facility has its own). */
  unitCode: string;
  /** The HSN / SAC code typed for a listed facility that has none. */
  hsn?: string;
  /** Outsourced work: the approved PCS the line is priced from, the vendor's price, and what ACDRI adds. The rate is then worked out, not typed. */
  pcs?: { id: string; vendorPaise: number; addKind: AddKind; addText: string };
}

const RATE_SOURCE_TEXT: Record<Authorised["source"], string> = { SPECIAL: "approved special rate", CARD: "customer rate card", LIST: "facility list" };

/** Where an authorised rate comes from, in words; a list rate says which of the two it is. */
const sourceTextOf = (a: Authorised, kind: "MSME" | "OEM" | null) => (a.source === "LIST" && kind ? `facility list, ${RATE_KIND_LABEL[kind]}` : RATE_SOURCE_TEXT[a.source]);

/**
 * ACDRI's quotation form: made from an enquiry (the company, address, GST, contact and reference email are copied in), changed while a
 * draft, or revised once sent. Rates, discounts and totals are worked out here as you type and again on the server when saved.
 */
export function QuotationBuilder({ data }: { data: BuilderData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const ex = data.existing?.content ?? null;
  const lead = data.lead;
  const mode = data.mode;

  const firstDept = ex?.deptCode ?? (lead && lead.deptCodes.length ? lead.deptCodes[0] : lead?.items[0]?.deptCode ?? "");
  const [deptCode, setDeptCode] = useState(firstDept && data.departments.some((d) => d.code === firstDept) ? firstDept : "");
  const [subject, setSubject] = useState(ex?.subject ?? lead?.title ?? "");
  const [quoteDate, setQuoteDate] = useState(ex?.quoteDate ?? data.today);
  const [validUntil, setValidUntil] = useState(ex?.validUntil ?? addDaysIso(data.today, data.defaults.validityDays));
  /** Null until it is typed: a new quotation then takes the code its facilities share, else the usual one (Settings). */
  const [typedSac, setTypedSac] = useState<string | null>(ex?.sacCode ?? null);
  const [leadTime, setLeadTime] = useState(ex ? String(ex.leadTimeDays ?? "") : String(data.defaults.leadTimeDays ?? ""));
  const [contactId, setContactId] = useState<string>(ex?.contactId ?? data.contacts[0]?.id ?? "");
  const startContact = data.contacts.find((c) => c.id === (ex?.contactId ?? data.contacts[0]?.id));
  const [kindAttention, setKindAttention] = useState(ex?.kindAttention ?? startContact?.name ?? "");
  const [contactDetails, setContactDetails] = useState(ex?.contactDetails ?? startContact?.phones.join(", ") ?? "");
  const [contactEmail, setContactEmail] = useState(ex?.contactEmail ?? startContact?.emails[0] ?? "");
  const [refEmailSubject, setRefEmailSubject] = useState(ex?.refEmailSubject ?? "");
  const [refEmailDate, setRefEmailDate] = useState(ex?.refEmailDate ?? "");
  const [ticked, setTicked] = useState<string[]>(ex?.discountKinds ?? []);
  const [special, setSpecial] = useState(ex?.specialDiscountPct != null ? String(ex.specialDiscountPct) : "");
  // The witness charge (Issue #112). A saved quotation keeps the percentage and what it is taken on that it was saved with; a new one uses Settings.
  // The box starts ticked when the enquiry's Test Request Form says the test is witnessed (a saved quotation shows what it was saved with).
  const witnessTerms: WitnessTerms | null = ex?.witness ?? (data.witness.pct != null ? { pct: data.witness.pct, base: data.witness.base } : null);
  const [witness, setWitness] = useState(ex ? !!ex.witness : data.witness.trfWitnessed && witnessTerms != null);
  // "OTHER": terms written by hand, when none on the list applies.
  const [paymentTermId, setPaymentTermId] = useState(ex?.paymentTermId ?? (ex?.paymentTermsText?.trim() ? "OTHER" : ""));
  const [termsOther, setTermsOther] = useState(ex?.paymentTermId ? "" : (ex?.paymentTermsText ?? ""));
  const [overridden, setOverridden] = useState(ex?.termsOverridden ?? false);
  const [termsText, setTermsText] = useState(ex?.terms ?? "");
  // Each added line gets its own key. A ref, not state: nothing is shown from it, and state must never be changed directly.
  const nextKey = useRef(100);
  const [lines, setLines] = useState<FormLine[]>(() => {
    if (ex)
      return ex.lines.map((l, i) => ({
        key: i,
        testDetails: l.testDetails,
        facility: l.facility,
        rate: paiseToRupees(l.ratePaise),
        // Hours x samples: the saved quantity is the product, the form shows its two numbers.
        hours: unitOf(l.unitCode).twoBoxes && l.samples ? String(Math.round((l.hours / l.samples) * 1000) / 1000) : String(l.hours),
        samples: l.samples ? String(l.samples) : "",
        unitCode: l.unitCode ?? "",
        hsn: l.hsnSac ?? "",
        // The vendor's price of now when the statement is approved, else the one the line was saved with; what ACDRI adds stays as it was.
        ...(l.pcsId && l.vendorPaise != null
          ? { pcs: { id: l.pcsId, vendorPaise: data.outsourced.find((p) => p.pcsId === l.pcsId)?.vendorPaise ?? l.vendorPaise, addKind: "RS" as const, addText: paiseToRupees(Math.max(0, l.ratePaise - l.vendorPaise)) } }
          : {}),
      }));
    const fromItems = (lead?.items ?? []).map((it, i) => ({ key: i, testDetails: [it.description, it.quantity ? `(${it.quantity})` : ""].filter(Boolean).join(" "), facility: "", rate: "", hours: "", samples: "", unitCode: "" }));
    return fromItems.length ? fromItems : [{ key: 0, testDetails: "", facility: "", rate: "", hours: "", samples: "", unitCode: "" }];
  });
  // Supplementary and revision extras.
  const [kind, setKind] = useState<RevisionKind>("REVISION");
  const [emailId, setEmailId] = useState("");
  // The customer's email and revised PO as files (the shared drag-and-drop upload), kept with the revision.
  const [emailFile, setEmailFile] = useState<{ id: string; name: string } | null>(null);
  const [poFile, setPoFile] = useState<{ id: string; name: string } | null>(null);

  const facilities = useMemo(() => data.facilities.filter((f) => f.deptCode === deptCode), [data.facilities, deptCode]);
  const facilityOf = (name: string) => facilities.find((f) => f.name.trim().toLowerCase() === name.trim().toLowerCase());
  /** The facility's list rate for this customer's type (MSME or OEM, Issue #113); none when the type cannot be told. */
  const listRateOf = (name: string): number | null => {
    const f = facilityOf(name);
    return f ? listRateFor(data.rateKind.kind, { rateMsmePaise: f.rateMsmePaise, rateOemPaise: f.ratePaise }) : null;
  };
  /** A list facility has its own unit; one that is only typed takes the unit chosen on the line (Issue #114). */
  const unitOfLine = (l: FormLine) => unitOf(facilityOf(l.facility) ? facilityOf(l.facility)!.unitCode : l.unitCode);
  const authFor = (l: FormLine): Authorised | null => (!l.pcs && l.facility.trim() ? authorisedRate(l.facility, deptCode || null, quoteDate, data.rateRows, listRateOf(l.facility)) : null);
  const parsed = lines.map((l) => {
    if (l.pcs) return { ratePaise: outsourcedPrice(l.pcs.vendorPaise, l.pcs.addKind, l.pcs.addText) ?? 0, hours: 1, typed: 1, samples: 0 };
    const u = unitOfLine(l);
    // Typed quantities are read strictly (digits, up to three decimals): "0x10" or "1e1" count as nothing typed, so the line asks for them again.
    const typed = strictDecimal(l.hours, 3) ?? 0;
    const samples = typedNumber(l.samples) || 0;
    return { ratePaise: rupeesToPaise(l.rate) ?? 0, hours: u.twoBoxes ? hoursTimesSamples(typed, samples) : typed, typed, samples };
  });
  /** What is wrong with the quantity boxes of a line, in plain words: "1,5" is refused, never read as 15 (Issue #118). */
  const qtyProblem = (l: FormLine): string | null => {
    if (l.pcs) return outsourcedPrice(l.pcs.vendorPaise, l.pcs.addKind, l.pcs.addText) == null ? "Please write what ACDRI adds in digits." : null;
    const u = unitOfLine(l);
    return quantityProblem(l.hours, u.twoBoxes ? "The hours" : `The ${u.qtyHeader.charAt(0).toLowerCase()}${u.qtyHeader.slice(1)}`) ?? (u.twoBoxes ? quantityProblem(l.samples, "The number of samples", 0) : null);
  };
  /** The rate box says at once when its text cannot be read; an empty one is asked for on saving (Issue #118). */
  const rateProblem = (l: FormLine): string | null => (!l.pcs && l.rate.trim() && rupeesToPaise(l.rate) == null ? "The rate must be in rupees, like 1500 or 1,500.50." : null);
  const leadTimeProblem = quantityProblem(leadTime, "The lead time", 0);
  const leadDays = leadTime.trim() && !leadTimeProblem ? typedNumber(leadTime) : null;
  const kindUsed = data.rateKind.kind;
  const sourceText = (a: Authorised) => sourceTextOf(a, kindUsed);
  const values = Object.fromEntries(data.discountKinds.map((k) => [k.key, k.pct]));
  const tickedPct = combinedTickedPct(ticked, values, data.maxDiscountPct);
  const specialRead = parsePercentStrict(special);
  const specialProblem = percentProblem(special, "The special discount");
  const specialPct = specialRead != null && specialRead > 0 ? specialRead : null;
  const taxRate = data.defaults.taxRate != null ? Number(data.defaults.taxRate) : null;
  // CGST + SGST or IGST by the customer's state (Issue #100). When the state is not known the quotation cannot be saved, and this says why.
  const place = { stateCode: data.tax.customerStateCode, outsideIndia: data.tax.outsideIndia };
  const taxMode = quoteTaxMode(data.tax.homeStateCode, place);
  const totals = sheetTotals(parsed, tickedPct, specialPct, taxRate, witness ? witnessTerms : null, taxMode);
  const taxRows = taxLines({ taxPaise: totals.taxPaise, taxRate, mode: taxMode });
  const taxProblem = taxStateProblem({ taxPaise: totals.taxPaise, homeStateCode: data.tax.homeStateCode, place });

  const paymentName = paymentTermId === "OTHER" ? termsOther.trim() : (data.paymentTerms.find((p) => p.id === paymentTermId)?.name ?? "");
  const generated = fillTerms(templateFor(data.defaults.deptTerms[deptCode], data.defaults.generalTerms), {
    leadTimeDays: leadDays,
    taxRate: data.defaults.taxRate,
    paymentTerm: paymentName,
    chequePayee: data.defaults.chequePayee,
  });
  const terms = overridden ? termsText : generated;

  const deviations = lines.filter((l, i) => {
    const a = authFor(l);
    return a && parsed[i].ratePaise > 0 && isDeviation(parsed[i].ratePaise, a);
  }).length;
  /** Typed rates that nothing authorises: a facility with no list rate at all, or a name not on the department's list. They go to approval too (Issue #113). */
  const noListRate = (l: FormLine) => {
    const f = facilityOf(l.facility);
    return !l.pcs && facilities.length > 0 && !!l.facility.trim() && !authFor(l) && !(f && hasAnyListRate({ rateMsmePaise: f.rateMsmePaise, rateOemPaise: f.ratePaise }));
  };
  const unlisted = lines.filter((l, i) => parsed[i].ratePaise > 0 && noListRate(l)).length;
  // On a revision: below the rate the quotation holds now for that facility (already approved), else below the authorised rate.
  const below = lines.some((l, i) => {
    const p = parsed[i].ratePaise;
    if (!(p > 0) || l.pcs) return false;
    const live = (ex?.lines ?? []).filter((x) => sameFacility(x.facility, l.facility)).map((x) => x.ratePaise);
    return live.length ? p < Math.min(...live) : isBelow(p, authFor(l));
  });
  const certs = data.company.certificates;
  const linesDiscountPct = tickedPct + (specialPct ?? 0);
  /** The line's own code, "" while it is needed, null when the quotation's applies (outsourced work, a facility not on the list). */
  const codeOf = (l: FormLine) => codeOfLine(l.pcs ? undefined : facilityOf(l.facility)?.hsnSac, l.hsn);
  const sacCode = typedSac ?? startingCode(lines.map(codeOf), data.defaults.sacCode);

  const removeLine = (key: number) => setLines((ls) => ls.filter((x) => x.key !== key));
  const setLine = (key: number, patch: Partial<FormLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickContact = (id: string) => {
    setContactId(id);
    const c = data.contacts.find((x) => x.id === id);
    if (c) {
      setKindAttention(c.name);
      setContactDetails(c.phones.join(", "));
      setContactEmail(c.emails[0] ?? "");
    }
  };
  const pickEmail = (id: string) => {
    setEmailId(id);
  };
  const pickRefEmail = (id: string) => {
    const e = lead?.emails.find((x) => x.id === id);
    if (e) {
      setRefEmailSubject(e.subject);
      setRefEmailDate(e.receivedAt ? e.receivedAt.slice(0, 10) : "");
    }
  };

  const input = () => ({
    leadId: lead?.id ?? null,
    companyId: data.company.id,
    contactId: contactId || null,
    deptCode,
    subject,
    quoteDate,
    validUntil,
    sacCode,
    leadTimeDays: leadDays,
    kindAttention,
    contactDetails,
    contactEmail,
    refEmailSubject,
    refEmailDate: refEmailDate || null,
    lines: lines.map((l, i) => ({ testDetails: l.testDetails, facility: l.facility, ratePaise: parsed[i].ratePaise, hours: parsed[i].typed, pcsId: l.pcs?.id ?? null, unitCode: l.pcs ? null : unitOfLine(l).code, samples: unitOfLine(l).twoBoxes ? parsed[i].samples : null, hsnSac: codeOf(l) === null ? null : (l.hsn ?? "") })),
    discountKinds: ticked,
    specialDiscountPct: specialPct,
    witness: witness && witnessTerms != null,
    paymentTermId: paymentTermId === "OTHER" ? null : paymentTermId || null,
    paymentTermsOther: paymentTermId === "OTHER" ? termsOther.trim() : "",
    terms,
    termsOverridden: overridden,
  });

  const done = (r: { quoteNo: string; id: string; approvalRequestId?: string | null; applied?: boolean; label?: string; requestId?: string | null; needsAsk?: boolean }, text: string) => {
    const approval = r.approvalRequestId || r.requestId;
    toast.success(
      r.needsAsk
        ? `${text} A rate or discount needs approval: the head of the department will be asked to request it.`
        : approval
          ? `${text} It needs approval first: see My approvals.`
          : text,
    );
    router.push(`/quotations/${r.id}`);
    router.refresh();
  };

  const save = () =>
    start(async () => {
      if (!deptCode) return void toast.error("Please choose the department.");
      if (specialProblem) return void toast.error(specialProblem);
      if (leadTimeProblem) return void toast.error(leadTimeProblem);
      for (const [i, l] of lines.entries()) {
        const p = qtyProblem(l);
        if (p) return void toast.error(`Line ${i + 1}: ${p}`);
        if (codeOf(l) === "" && readCode(l.hsn) === null) return void toast.error(`Line ${i + 1}: ${CODE_WRONG}`);
      }
      if (mode === "new") {
        let reason: string | undefined;
        if (quoteDate < data.today) {
          const r = await askReason({ title: "This quotation is dated in the past", description: "Say why it is backdated. It is kept in the history.", confirmLabel: "Save quotation" });
          if (!r) return;
          reason = r;
        }
        const res = await createQuotationAction(input(), reason);
        if (!res.ok) return void toast.error(res.message);
        return done(res.data, `Quotation ${res.data.quoteNo} saved.`);
      }
      if (mode === "edit" && data.existing) {
        const reason = await askReason({ title: `Why are you changing quotation ${data.existing.quoteNo}?`, description: "It has not been sent yet. The reason is kept in the history.", confirmLabel: "Save changes" });
        if (!reason) return;
        const res = await updateQuotationAction(data.existing.id, input(), reason);
        if (!res.ok) return void toast.error(res.message);
        return done({ ...res.data, id: data.existing.id }, "Changes saved.");
      }
      if (mode === "revise" && data.existing) {
        const what = kind === "SUPPLEMENTARY" ? "supplementary quotation" : kind === "AMENDMENT" ? "amendment" : "revision";
        const reason = await askReason({ title: `Why this ${what}?`, description: "The earlier version is kept. The reason is kept in the history.", confirmLabel: `Save ${what}` });
        if (!reason) return;
        const res = await reviseQuotationAction(data.existing.id, input(), { kind, reason, emailId: emailId || null, emailFileId: emailFile?.id ?? null, poFileId: kind === "SUPPLEMENTARY" ? (poFile?.id ?? null) : null });
        if (!res.ok) return void toast.error(res.message);
        return done({ ...res.data, id: data.existing.id }, `${res.data.label} saved.`);
      }
    });

  const addLine = () => {
    const key = nextKey.current++;
    setLines((ls) => (ls.length >= 100 ? ls : [...ls, { key, testDetails: "", facility: "", rate: "", hours: "", samples: "", unitCode: "" }]));
  };

  /** Every part goes to a vendor: the line copied from the enquiry has nothing to price in-house. */
  const wholeJob = data.parts.length > 0 && data.parts.every((p) => p.withVendor);
  /** Puts approved outsourced work on the quotation, in place of a first line that is still empty. */
  const addOutsourced = (p: ApprovedPcs) => {
    const line: FormLine = {
      key: nextKey.current++, testDetails: p.title, facility: OUTSOURCED_FACILITY, rate: "", hours: "1", samples: "", unitCode: "",
      pcs: { id: p.pcsId, vendorPaise: p.vendorPaise, ...(p.acdriPaise != null ? { addKind: "RS" as const, addText: paiseToRupees(p.acdriPaise) } : p.marginPct != null ? { addKind: "PCT" as const, addText: String(p.marginPct) } : { addKind: "RS" as const, addText: "" }) },
    };
    setLines((ls) => {
      const kept = ls.filter((l) => l.pcs || !untouchedLine(l, wholeJob));
      return kept.length >= 100 || kept.some((l) => l.pcs?.id === p.pcsId) ? ls : [...kept, line];
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {reasonDialog}
      {lead && !lead.quotable && mode === "new" ? (
        <div role="alert" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            This enquiry is at the step “{lead.stageName}”. A quotation is made at the Quotation, Approvals, Quotation to Customer, Negotiation or ERP Quotation step. Move the enquiry there first.
          </p>
        </div>
      ) : null}
      {lead?.quotable && lead.block && mode === "new" ? (
        <div role="alert" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            {lead.block.message}{" "}
            <Link href={lead.block.link} className="font-medium underline underline-offset-4">
              {lead.block.linkLabel}
            </Link>
          </p>
        </div>
      ) : null}
      {mode === "new" && data.numberingProblem ? (
        <div role="alert" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>{data.numberingProblem} You can fill in the form, but it cannot be saved until then.</p>
        </div>
      ) : null}
      {data.company.redFlag ? (
        <div role="alert" className="flex gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
          <Flag className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>Red flag:</strong> {data.company.name} was escalated as a suspicious customer{data.company.redFlagReason ? `: ${data.company.redFlagReason}` : "."} Check the customer history before you go on.
          </p>
        </div>
      ) : null}

      <Panel
        title="Customer"
        icon={FileText}
        action={<CustomerHistoryButton companyId={data.company.id} companyName={data.company.name} />}
      >
        <p className="text-sm text-muted-foreground">Copied from the enquiry and the company. A later change to the company does not change a quotation that was already made.</p>
        <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-[10rem_1fr]">
          <dt className="text-muted-foreground">Company</dt>
          <dd className="font-medium">{data.company.name}</dd>
          <dt className="text-muted-foreground">Address</dt>
          <dd>{[...data.company.addressLines, [data.company.city, data.company.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "Not given yet"}</dd>
          <dt className="text-muted-foreground">GST number</dt>
          <dd>{data.company.gstin || "Not given yet"}</dd>
          {lead ? (
            <>
              <dt className="text-muted-foreground">Enquiry</dt>
              <dd>
                {lead.leadNo} · {lead.title}
              </dd>
            </>
          ) : null}
        </dl>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Labelled label="Contact person (kind attention)">
            <select className={selectCls} value={contactId} onChange={(e) => pickContact(e.target.value)} aria-label="Contact person">
              <option value="">Someone else (type below)</option>
              {data.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.designation ? `, ${c.designation}` : ""}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Kind attention">
            <Input value={kindAttention} onChange={(e) => setKindAttention(e.target.value)} maxLength={200} />
          </Labelled>
          <Labelled label="Contact details">
            <Input value={contactDetails} onChange={(e) => setContactDetails(e.target.value)} maxLength={300} />
          </Labelled>
          <Labelled label="Email">
            <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} maxLength={200} />
          </Labelled>
          {lead && lead.emails.length ? (
            <Labelled label="Reference email (an email on the enquiry)">
              <select className={selectCls} defaultValue="" onChange={(e) => pickRefEmail(e.target.value)} aria-label="Reference email">
                <option value="">Choose one, or type below</option>
                {lead.emails.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.subject}
                  </option>
                ))}
              </select>
            </Labelled>
          ) : null}
          <Labelled label="Reference email subject">
            <Input value={refEmailSubject} onChange={(e) => setRefEmailSubject(e.target.value)} maxLength={300} />
          </Labelled>
          <Labelled label="Email dated">
            <Input type="date" value={refEmailDate} onChange={(e) => setRefEmailDate(e.target.value)} />
          </Labelled>
        </div>
      </Panel>

      <Panel title="Quotation">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Department *" hint="Sets the number, the facility list and the terms.">
            <select className={selectCls} value={deptCode} onChange={(e) => setDeptCode(e.target.value)} aria-label="Department">
              <option value="">Choose the department</option>
              {data.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Subject *">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} />
          </Labelled>
          <Labelled label="Date" hint={mode === "new" ? "Today. An earlier date needs a reason." : undefined}>
            <Input type="date" value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} />
          </Labelled>
          <Labelled label="Valid until">
            <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </Labelled>
          <Labelled label="HSN/SAC code" hint="For outsourced work and facilities that are not on the list. The other lines show their own code below.">
            <Input value={sacCode} onChange={(e) => setTypedSac(e.target.value)} maxLength={40} />
          </Labelled>
          <Labelled label="Lead time (days)" hint="Shown in the terms.">
            <Input inputMode="numeric" value={leadTime} onChange={(e) => setLeadTime(e.target.value)} maxLength={4} />
          </Labelled>
        </div>
      </Panel>

      <PartsPanel parts={data.parts} inHouseLines={lines.filter((l) => !l.pcs && l.facility.trim()).length} vendorLines={lines.filter((l) => l.pcs).length} />
      <OutsourcedPanel items={data.outsourced} used={lines.flatMap((l) => (l.pcs ? [l.pcs.id] : []))} onAdd={addOutsourced} />

      <Panel
        title="Lines"
        action={
          <Button type="button" variant="outline" onClick={addLine}>
            <Plus aria-hidden /> Add a line
          </Button>
        }
      >
        {kindUsed ? (
          <p className="mb-3 text-sm text-muted-foreground">
            List rates for this customer: <span className="font-medium text-foreground">{RATE_KIND_LABEL[kindUsed]}</span> ({[data.rateKind.types.length ? `customer type: ${data.rateKind.types.join(", ")}` : "", data.rateKind.tags.length ? `customer tag: ${data.rateKind.tags.join(", ")}` : ""].filter(Boolean).join("; ")}). An approved special rate or the customer&apos;s own rate card still comes first.
          </p>
        ) : (
          <p role="status" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {data.rateKind.problem} The list rates are not filled in until then.
          </p>
        )}
        <datalist id="facility-list">
          {facilities.map((f) => (
            <option key={f.name} value={f.name} />
          ))}
        </datalist>
        {!deptCode ? <p className="mb-3 text-sm text-muted-foreground">Choose the department first: its facility list appears when you write the facility.</p> : facilities.length === 0 ? <p className="mb-3 text-sm text-muted-foreground">This department has no facility list yet (Settings &gt; Quotations). Write the facility and the rate by hand.</p> : null}
        <LineTable>
          {lines.map((l, i) => {
            const a = authFor(l);
            const unit = l.pcs ? QUOTE_UNITS.PER_JOB : unitOfLine(l);
            const statement = l.pcs ? data.outsourced.find((p) => p.pcsId === l.pcs!.id) : undefined;
            const onList = !l.pcs && !!facilityOf(l.facility);
            /** The customer's kind is known, the facility has list rates but none of that kind (Issue #113): said in plain words, nothing is filled in. */
            const noKindRate = onList ? missingKindRateProblem(kindUsed, l.facility, { rateMsmePaise: facilityOf(l.facility)!.rateMsmePaise, rateOemPaise: facilityOf(l.facility)!.ratePaise }) : "";
            const rateP = parsed[i].ratePaise;
            const dev = a && rateP > 0 && isDeviation(rateP, a);
            return (
              <LineRow key={l.key}>
                <div className="flex items-center justify-between font-medium sm:col-span-full xl:col-span-1 xl:min-h-9 xl:text-sm">
                  <span>
                    <span className="xl:sr-only">Line </span>
                    {i + 1}
                  </span>
                  {lines.length > 1 ? (
                    <Button type="button" size="sm" variant="ghost" className="xl:hidden" onClick={() => removeLine(l.key)} aria-label={`Remove line ${i + 1}`}>
                      <Trash2 aria-hidden /> Remove
                    </Button>
                  ) : null}
                </div>
                <LineCell label="Test details" className="sm:col-span-full xl:col-span-1">
                  <textarea className={cn(textareaCls, "xl:min-h-9 xl:rounded-lg xl:px-2 xl:py-1.5 xl:text-sm")} rows={2} value={l.testDetails} onChange={(e) => setLine(l.key, { testDetails: e.target.value })} maxLength={600} />
                </LineCell>
                <LineCell label="Facility used">
                  <Input
                    className={LINE_INPUT}
                    list={l.pcs ? undefined : "facility-list"}
                    title={l.facility || undefined}
                    value={l.facility}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (l.pcs) return setLine(l.key, { facility: v });
                      const auth = v.trim() ? authorisedRate(v, deptCode || null, quoteDate, data.rateRows, listRateOf(v)) : null;
                      setLine(l.key, { facility: v, ...(sameFacility(v, l.facility) ? {} : { hsn: "" }), ...(auth && !l.rate ? { rate: paiseToRupees(auth.ratePaise) } : {}) });
                    }}
                    maxLength={200}
                  />
                </LineCell>
                {onList && !facilityOf(l.facility)!.hsnSac ? (
                  <LineCell label="HSN/SAC">
                    <Input className={cn(LINE_INPUT, !codeOf(l) && "border-amber-500")} inputMode="numeric" value={l.hsn ?? ""} maxLength={10} placeholder="Needed" aria-invalid={readCode(l.hsn) === null} onChange={(e) => setLine(l.key, { hsn: e.target.value })} />
                  </LineCell>
                ) : (
                  <LineCell label="HSN/SAC" as="div">
                    <LineValue>{(codeOf(l) ?? (sacCode || data.defaults.sacCode)) || "–"}</LineValue>
                  </LineCell>
                )}
                {l.facility.trim() && !onList && !l.pcs ? (
                  <LineCell label="Unit of this line">
                    <select className={cn(selectCls, LINE_INPUT, "xl:px-1")} value={l.unitCode} onChange={(e) => setLine(l.key, { unitCode: e.target.value })} aria-label={`Unit of line ${i + 1}`}>
                      <option value="">{QUOTE_UNITS[DEFAULT_QUOTE_UNIT].per}</option>
                      {QUOTE_UNIT_CODES.filter((c) => c !== DEFAULT_QUOTE_UNIT).map((c) => (
                        <option key={c} value={c}>
                          {QUOTE_UNITS[c].per}
                        </option>
                      ))}
                    </select>
                  </LineCell>
                ) : (
                  <LineCell label="Unit" as="div" className="hidden xl:flex">
                    <LineValue>{unit.per}</LineValue>
                  </LineCell>
                )}
                {l.pcs ? (
                  <LineCell label="Jobs" as="div">
                    <LineValue right>1</LineValue>
                  </LineCell>
                ) : unit.twoBoxes ? (
                  <div className="grid grid-cols-2 gap-2 xl:grid-cols-1 xl:gap-1">
                    <LineCell label="Hours">
                      <Input className={cn(LINE_INPUT, "xl:text-right")} inputMode="decimal" title="Hours" value={l.hours} onChange={(e) => setLine(l.key, { hours: e.target.value })} placeholder="Hours" />
                    </LineCell>
                    <LineCell label="Samples">
                      <Input className={cn(LINE_INPUT, "xl:text-right")} inputMode="numeric" title="Samples" value={l.samples} onChange={(e) => setLine(l.key, { samples: e.target.value })} placeholder="Samples" />
                    </LineCell>
                  </div>
                ) : (
                  <LineCell label={unit.qtyBox}>
                    <Input className={cn(LINE_INPUT, "xl:text-right")} inputMode="decimal" value={l.hours} onChange={(e) => setLine(l.key, { hours: e.target.value })} />
                  </LineCell>
                )}
                <LineCell label={`Rate ${unit.per} (Rs)`}>
                  <Input className={cn(LINE_INPUT, "xl:text-right", l.pcs && "bg-secondary")} inputMode="decimal" readOnly={!!l.pcs} value={l.pcs ? paiseToRupees(parsed[i].ratePaise) : l.rate} aria-invalid={!!rateProblem(l)} onChange={(e) => setLine(l.key, { rate: e.target.value })} />
                </LineCell>
                <LineCell label="Discount" as="div" className="hidden xl:flex">
                  <LineValue right>{linesDiscountPct || "–"}</LineValue>
                </LineCell>
                <LineCell label="Vendor's cost, before GST (Rs)" as="div" className={l.pcs ? undefined : "hidden xl:flex"}>
                  <LineValue right>{l.pcs ? paiseToRupees(l.pcs.vendorPaise) : "–"}</LineValue>
                </LineCell>
                <LineCell label="ACDRI adds" as="div" className={l.pcs ? undefined : "hidden xl:flex"}>
                  {l.pcs ? <AcdriAdds index={i} addKind={l.pcs.addKind} addText={l.pcs.addText} bad={!!qtyProblem(l)} onChange={(patch) => setLine(l.key, { pcs: { ...l.pcs!, ...patch } })} /> : <LineValue>–</LineValue>}
                </LineCell>
                <LineCell label="Value (Rs)" as="div">
                  <LineValue right>{paiseToRupees(lineValuePaise(parsed[i]))}</LineValue>
                </LineCell>
                <div className="hidden xl:block">
                  {lines.length > 1 ? (
                    <Button type="button" size="icon" variant="ghost" className="size-6 xl:mt-1.5" onClick={() => removeLine(l.key)} aria-label={`Remove line ${i + 1}`}>
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
                <LineNotes>
                {l.pcs ? <OutsourcedNotes vendorPaise={l.pcs.vendorPaise} from={statement ? `PCS ${statement.pcsNo}, ${statement.vendorName}` : ""} addKind={l.pcs.addKind} addText={l.pcs.addText} discountPct={linesDiscountPct} /> : null}
                {l.facility.trim() && !onList && !l.pcs ? <p className="mt-2 text-sm text-muted-foreground">A facility that is not on the list is charged per hour unless you choose another unit.</p> : null}
                {onList && codeOf(l) === "" ? (
                  <p role="status" className="mt-2 text-sm font-medium text-amber-800">
                    {readCode(l.hsn) === null ? CODE_WRONG : `${CODE_NEEDED}: this facility has none in Settings, so type it on the line. The quotation can be saved without it; the sales order and the invoice cannot be made final.`}
                  </p>
                ) : null}
                {rateProblem(l) ? (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {rateProblem(l)}
                  </p>
                ) : null}
                {qtyProblem(l) && !l.pcs ? (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {qtyProblem(l)}
                  </p>
                ) : null}
                {unit.twoBoxes && parsed[i].hours > 0 ? <p className="mt-2 text-sm text-muted-foreground">{l.hours} hours x {l.samples} samples = {parsed[i].hours} hours x samples.</p> : null}
                {a ? (
                  <p className={`mt-2 text-sm ${dev ? "font-medium text-amber-800" : "text-muted-foreground"}`}>
                    {dev ? <AlertTriangle className="mr-1 inline size-4" aria-hidden /> : null}
                    {dev ? `This rate is different from the authorised ${formatINR(a.ratePaise)} (${sourceText(a)}). It will need approval before the quotation is sent.` : `Authorised rate: ${formatINR(a.ratePaise)} ${unit.per} (${sourceText(a)}).`}
                  </p>
                ) : l.facility.trim() && onList && !kindUsed && (facilityOf(l.facility)!.ratePaise != null || facilityOf(l.facility)!.rateMsmePaise != null) ? (
                  <p className="mt-2 text-sm font-medium text-amber-800">{data.rateKind.problem}</p>
                ) : l.facility.trim() && noKindRate ? (
                  <p className="mt-2 text-sm font-medium text-amber-800">{noKindRate}</p>
                ) : l.facility.trim() && !l.pcs ? (
                  <p className="mt-2 text-sm text-muted-foreground">{facilities.length && !facilityOf(l.facility) ? "This facility is not on the department's list, so type the rate." : "No authorised rate is set for this facility yet, so type the rate."}{noListRate(l) ? " It needs approval before the quotation is sent." : ""}</p>
                ) : null}
                </LineNotes>
              </LineRow>
            );
          })}
        </LineTable>
        {linesDiscountPct > 0 ? <p className="mt-3 text-sm text-muted-foreground">The amounts are before the discount of {linesDiscountPct}%, which is taken off once, in the total below.</p> : null}
        {deviations ? (
          <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {deviations} line{deviations === 1 ? "" : "s"} differ{deviations === 1 ? "s" : ""} from the authorised rate. When you save, an approval request goes to the approvers in the approval table (row 1) and the quotation cannot be sent until it is approved.
          </p>
        ) : null}
        {unlisted ? (
          <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {unlisted} line{unlisted === 1 ? " has" : "s have"} a typed rate for a facility with no list rate, or not on the department&apos;s list. When you save, {unlisted === 1 ? "it goes" : "they go"} to the approvers in the approval table (row 1) and the quotation cannot be sent until {unlisted === 1 ? "it is" : "they are"} approved.
          </p>
        ) : null}
      </Panel>

      <Panel title="Discounts">
        <p className="mb-3 text-sm text-muted-foreground">Tick the ones that apply. They combine. MCCIA and MSME need a certificate on the company that has not run out.</p>
        <ul className="flex flex-col gap-2">
          {data.discountKinds.map((k) => {
            const def = DISCOUNT_KINDS.find((d) => d.key === k.key)!;
            const problem = certificateProblem(def, certs, data.today);
            const warning = certificateWarning(def, certs, data.today, data.alertDays);
            const on = ticked.includes(k.key);
            return (
              <li key={k.key} className="flex flex-col gap-1 rounded-lg border p-3">
                <label className={`flex items-center gap-3 ${problem && !on ? "opacity-70" : ""}`}>
                  <Checkbox checked={on} disabled={!!problem && !on} onCheckedChange={(v) => setTicked((t) => (v ? [...new Set([...t, k.key])] : t.filter((x) => x !== k.key)))} aria-label={k.label} />
                  <span className="font-medium">{k.label}</span>
                  <span className="text-sm text-muted-foreground">{k.pct != null ? `${k.pct}%` : "percentage not set yet (Settings > Quotations)"}</span>
                </label>
                {problem ? <p className="text-sm text-red-700">{problem}</p> : warning ? <p className="text-sm text-amber-800">{warning}</p> : null}
              </li>
            );
          })}
        </ul>
        {data.maxDiscountPct != null ? <p className="mt-2 text-sm text-muted-foreground">The ticked discounts together are never more than {data.maxDiscountPct}%.</p> : null}
        <div className="mt-4 max-w-sm">
          <Labelled label="Special discount (%)" hint="Not a tick box. It always needs approval: the head of the department asks, then the AGM and the MD answer (My approvals).">
            <Input inputMode="decimal" value={special} onChange={(e) => setSpecial(e.target.value)} maxLength={8} aria-invalid={!!specialProblem} />
          </Labelled>
          {specialProblem ? <p role="alert" className="mt-1 text-sm text-red-700">{specialProblem}</p> : null}
        </div>
      </Panel>

      <WitnessPanel terms={witnessTerms} ticked={witness} onChange={setWitness} chargePaise={totals.witnessPaise} trfWitnessed={data.witness.trfWitnessed} />

      <Panel title="Payment and terms">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Payment terms *" hint="Choose the one that applies. It is never picked for you.">
            <select className={selectCls} value={paymentTermId} onChange={(e) => setPaymentTermId(e.target.value)} aria-label="Payment terms">
              <option value="">Not chosen yet</option>
              {data.paymentTerms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="OTHER">Other</option>
            </select>
          </Labelled>
          <label className="flex items-center gap-3 self-end pb-2">
            <Checkbox
              checked={overridden}
              onCheckedChange={(v) => {
                if (v) setTermsText(generated);
                setOverridden(!!v);
              }}
              aria-label="Change the terms for this quotation only"
            />
            <span>Change the terms for this quotation only</span>
          </label>
        </div>
        {paymentTermId === "OTHER" ? (
          <Labelled label="Write the payment terms *" className="mt-4" hint="Printed on the quotation, and kept in History.">
            <Input value={termsOther} maxLength={300} onChange={(e) => setTermsOther(e.target.value)} />
          </Labelled>
        ) : null}
        <Labelled label="Terms and conditions" className="mt-4" hint={overridden ? "Your own wording for this quotation." : "The department's wording, filled in from the lead time, tax, payment terms and the cheque payee in Settings."}>
          <textarea className={textareaCls} rows={5} value={terms} readOnly={!overridden} onChange={(e) => setTermsText(e.target.value)} maxLength={6000} aria-label="Terms and conditions" />
        </Labelled>
        {overridden ? (
          <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setOverridden(false)}>
            Go back to the standard wording
          </Button>
        ) : null}
      </Panel>

      {mode === "revise" ? (
        <Panel title="This revision">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="What is it?">
              <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as RevisionKind)} aria-label="Kind of revision">
                <option value="REVISION">Revision (the customer asked for other rates or scope)</option>
                <option value="AMENDMENT">Amendment (a correction)</option>
                <option value="SUPPLEMENTARY">Supplementary quotation (more work after the first one)</option>
              </select>
            </Labelled>
            {lead && lead.emails.length ? (
              <Labelled label="Customer's email about it (optional)">
                <select className={selectCls} value={emailId} onChange={(e) => pickEmail(e.target.value)} aria-label="Customer email">
                  <option value="">None</option>
                  {lead.emails.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.subject}
                    </option>
                  ))}
                </select>
              </Labelled>
            ) : null}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 font-medium">{kind === "SUPPLEMENTARY" ? "The customer's email asking for it" : "The customer's email about it"}</p>
              {emailFile ? (
                <AttachedFile file={emailFile} onRemove={() => setEmailFile(null)} />
              ) : (
                <FileDropzone env={data.uploadEnv} multiple={false} onUploaded={(f) => setEmailFile(f[0] ? { id: f[0].id, name: f[0].name } : null)} id="customer-email-file" hint="Save the email as a file (EML or MSG), or a PDF or picture of it, and drop it here." />
              )}
            </div>
            {kind === "SUPPLEMENTARY" ? (
              <div>
                <p className="mb-1 font-medium">The customer&apos;s revised PO</p>
                {poFile ? <AttachedFile file={poFile} onRemove={() => setPoFile(null)} /> : <FileDropzone env={data.uploadEnv} multiple={false} onUploaded={(f) => setPoFile(f[0] ? { id: f[0].id, name: f[0].name } : null)} id="revised-po" hint="PDF, picture, Word or Excel, up to 50 MB" />}
              </div>
            ) : null}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Both are kept with this version and can be opened from the quotation afterwards.</p>
          <p className="mt-3 text-sm text-muted-foreground">
            Each one keeps its own number (R1, R2 ... or S1 ...) and the earlier version stays in the history. It needs approval only if a rate goes below the approved rate or the payment terms change.
            {below ? " A rate on this form is below the approved rate." : ""}
          </p>
        </Panel>
      ) : null}

      <Panel title="Total">
        <dl className="ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
          <dt>Sub total</dt>
          <dd className="text-right">{formatINR(totals.subtotalPaise)}</dd>
          {totals.discountPaise > 0 ? (
            <>
              <dt>Discount ({tickedPct + (specialPct ?? 0)}%)</dt>
              <dd className="text-right">- {formatINR(totals.discountPaise)}</dd>
            </>
          ) : null}
          {witness && witnessTerms ? (
            <>
              <dt className="wrap-anywhere">{witnessRowLabel(witnessTerms)}</dt>
              <dd className="text-right">{formatINR(totals.witnessPaise)}</dd>
              <dt>Taxable value</dt>
              <dd className="text-right">{formatINR(totals.taxablePaise)}</dd>
            </>
          ) : null}
          {taxRows.map((t) => (
            <Fragment key={t.label}>
              <dt>{t.label}</dt>
              <dd className="text-right">{formatINR(t.paise)}</dd>
            </Fragment>
          ))}
          <dt className="font-semibold">Total amount in Rs</dt>
          <dd className="text-right text-lg font-semibold">{formatINR(totals.totalPaise)}</dd>
        </dl>
        {!taxRate ? <p className="mt-1 text-right text-sm text-muted-foreground">No tax: the tax rate in Settings is 0.</p> : null}
        {taxProblem ? (
          <p role="alert" className="mt-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            {taxProblem}
          </p>
        ) : null}
        {specialPct != null ? <p className="mt-1 text-right text-sm text-amber-800">A special discount needs approval before the quotation is sent: the head of the department asks for it, then the AGM and the MD answer.</p> : null}
      </Panel>

      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" size="lg" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" size="lg" onClick={save} disabled={pending || (mode === "new" && ((!!lead && (!lead.quotable || !!lead.block)) || !!data.numberingProblem))}>
          {/* Nothing is added to or taken out of the button when a save starts or ends: the spinner is always there (hidden when idle) and the
              label has its own element. React puts a new node "before" a sibling it remembers; if the browser has replaced the label's text
              node in the meantime (a translation or text-rewriting extension, Issue #95) that insert fails and the whole page is replaced. */}
          <Loader2 className={pending ? "animate-spin" : "hidden"} aria-hidden />
          <span>{mode === "new" ? "Save quotation" : mode === "edit" ? "Save changes" : "Save revision"}</span>
        </Button>
      </div>
    </div>
  );
}
