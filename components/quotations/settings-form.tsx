"use client";

import { Plus, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { saveDeptQuoteSettingsAction, saveFacilityAction, saveQuoteSettingsAction, saveSignoffAction, saveSignoffModeAction, saveWitnessSettingsAction } from "@/lib/actions/quote-settings";
import { COUNTER_RESET_LABEL, COUNTER_RESETS, COUNTER_SCOPE_LABEL, COUNTER_SCOPES, counterChoiceProblem, counterPatternProblem, DEFAULT_NUMBER_PATTERN, formatQuoteNumber, patternProblem } from "@/lib/quotes/number";
import { tokenLabel } from "@/lib/org/approval-table";
import { MAKER_LABEL, MAKER_TOKEN, SIGNOFF_MODE_LABEL, SIGNOFF_MODES, type SignoffMode } from "@/lib/quotes/sign-lines";
import { formatINR } from "@/lib/pricing";
import type { FacilityGap } from "@/lib/quotes/facility-gaps";
import { TERMS_PLACEHOLDERS } from "@/lib/quotes/terms";
import { DEFAULT_QUOTE_UNIT, QUOTE_UNIT_CODES, QUOTE_UNITS, unitOf } from "@/lib/quotes/units";
import { isWitnessBase, WITNESS_BASE_LABEL, WITNESS_BASES, witnessPctProblem } from "@/lib/quotes/witness";
import type { BlobEnv } from "@/lib/files";
import type { QuoteSettingsData } from "@/lib/quotes-data";

const ROLE_TOKENS = [MAKER_TOKEN, "level:11", "agm", "md", "level:10", "level:4", "level:2", "level:5", "level:3"];

/** Settings > Quotations: the sheet, numbers, tax, discounts, terms and Test Request Form wording, facility lists and the sign-off lines. */
export function QuoteSettingsForm({ data, uploadEnv }: { data: QuoteSettingsData; uploadEnv: BlobEnv }) {
  return (
    <div className="flex flex-col gap-8">
      <General data={data} />
      <WitnessCharges data={data} />
      <FacilitiesToComplete data={data} />
      <Facilities data={data} />
      <Departments data={data} />
      <Signoffs data={data} uploadEnv={uploadEnv} />
    </div>
  );
}

function General({ data }: { data: QuoteSettingsData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState({
    numberPattern: data.numberPattern,
    numberPrefix: data.numberPrefix,
    counterScope: data.counterScope,
    counterReset: data.counterReset,
    isoLine: data.isoLine,
    letterhead: data.letterhead,
    website: data.website,
    registeredOffice: data.registeredOffice,
    cin: data.cin,
    chequePayee: data.chequePayee,
    sacCode: data.sacCode,
    taxRate: data.taxRate,
    leadTimeDays: data.leadTimeDays,
    maxDiscountPct: data.maxDiscountPct,
    defaultTerms: data.defaultTerms,
    trfReminderDays: data.trfReminderDays,
    trfTerms: data.trfTerms,
  });
  const [discounts, setDiscounts] = useState(Object.fromEntries(data.discountKinds.map((d) => [d.key, d.pct])));
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const setChoice = (k: "counterScope" | "counterReset") => (e: React.ChangeEvent<HTMLSelectElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const problem = patternProblem(v.numberPattern) ?? counterPatternProblem(v.numberPattern, v.counterScope || null, v.counterReset || null);
  const notChosen = counterChoiceProblem(v.counterScope, v.counterReset);
  const example = problem ? "" : formatQuoteNumber(v.numberPattern, { prefix: v.numberPrefix, dept: "ENV", date: "2026-12-19", fy: "2026-27", seq: 72 });
  const save = () =>
    start(async () => {
      const r = await saveQuoteSettingsAction({ ...v, discounts: data.discountKinds.map((d) => ({ key: d.key, pct: discounts[d.key] ?? "" })) });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Quotation settings saved.");
      router.refresh();
    });
  return (
    <Panel title="The sheet, numbers, tax and discounts">
      <div className="flex flex-col gap-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <Labelled label="ISO line (top of the sheet)">
            <Input value={v.isoLine} onChange={set("isoLine")} maxLength={300} />
          </Labelled>
          <Labelled label="Website">
            <Input value={v.website} onChange={set("website")} maxLength={200} />
          </Labelled>
          <Labelled label="Letterhead text (address lines under the name)" className="sm:col-span-2">
            <textarea className={textareaCls} rows={3} value={v.letterhead} onChange={set("letterhead")} maxLength={500} />
          </Labelled>
          <Labelled label="Registered office (foot of the sheet)" className="sm:col-span-2">
            <textarea className={textareaCls} rows={2} value={v.registeredOffice} onChange={set("registeredOffice")} maxLength={500} />
          </Labelled>
          <Labelled label="CIN">
            <Input value={v.cin} onChange={set("cin")} maxLength={60} />
          </Labelled>
          <Labelled label="Cheque payee (cheques in favour of)">
            <Input value={v.chequePayee} onChange={set("chequePayee")} maxLength={200} />
          </Labelled>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Number pattern" hint={problem ?? `Example: ${example}. Use {prefix}, {dept}, {mm}, {yy}, {fy} and {seq}. The running number counts as chosen below, and a number is never used twice.`}>
            <Input value={v.numberPattern} onChange={set("numberPattern")} maxLength={80} placeholder={DEFAULT_NUMBER_PATTERN} />
          </Labelled>
          <Labelled label="Prefix ({prefix})">
            <Input value={v.numberPrefix} onChange={set("numberPrefix")} maxLength={30} />
          </Labelled>
          <Labelled label="How the running number counts" hint="Not chosen for you: ACDRI decides.">
            <select className={selectCls} value={v.counterScope} onChange={setChoice("counterScope")} aria-label="How the running number counts">
              <option value="">Not chosen yet</option>
              {COUNTER_SCOPES.map((k) => (
                <option key={k} value={k}>
                  {COUNTER_SCOPE_LABEL[k]}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="When the running number starts again" hint="Not chosen for you: ACDRI decides. A number already used is never used again, whatever is chosen.">
            <select className={selectCls} value={v.counterReset} onChange={setChoice("counterReset")} aria-label="When the running number starts again">
              <option value="">Not chosen yet</option>
              {COUNTER_RESETS.map((k) => (
                <option key={k} value={k}>
                  {COUNTER_RESET_LABEL[k]}
                </option>
              ))}
            </select>
          </Labelled>
          {notChosen ? (
            <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 sm:col-span-2">
              Until both are chosen, no quotation can be saved: it would have no number. Changing a choice later starts a new running number; numbers already given stay as they are.
            </p>
          ) : null}
          <Labelled label="SAC code" hint="Shown on the sheet. Left empty until ACDRI gives it.">
            <Input value={v.sacCode} onChange={set("sacCode")} maxLength={40} />
          </Labelled>
          <Labelled label="Tax rate (%)" hint={`Empty = the standard GST rate in Settings (now ${data.standardGstPct}%). Type 0 for no tax. The sheet shows CGST + SGST for a customer in the home state, IGST for any other.`}>
            <Input inputMode="decimal" value={v.taxRate} onChange={set("taxRate")} />
          </Labelled>
          <Labelled label="Lead time (days)" hint="Empty until ACDRI gives it.">
            <Input inputMode="numeric" value={v.leadTimeDays} onChange={set("leadTimeDays")} />
          </Labelled>
          <Labelled label="Largest discount in total (%)" hint="The ticked discounts together never go above this. Empty = no limit.">
            <Input inputMode="decimal" value={v.maxDiscountPct} onChange={set("maxDiscountPct")} />
          </Labelled>
        </section>

        <section>
          <h3 className="mb-1 font-semibold text-primary">Discounts (tick boxes on the quotation)</h3>
          <p className="mb-3 text-sm text-muted-foreground">The percentage of each one. Empty until ACDRI gives the value: a ticked box with no percentage gives no discount. A special discount is not a tick box; it always goes to the MD.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {data.discountKinds.map((d) => (
              <Labelled key={d.key} label={`${d.label} (%)`}>
                <Input inputMode="decimal" value={discounts[d.key] ?? ""} onChange={(e) => setDiscounts((o) => ({ ...o, [d.key]: e.target.value }))} />
              </Labelled>
            ))}
          </div>
        </section>

        <section className="grid gap-4">
          <Labelled label="Standard terms and conditions" hint={`Used for a department that has none of its own. You can write ${TERMS_PLACEHOLDERS.join(", ")} and they are filled in for each quotation.`}>
            <textarea className={textareaCls} rows={8} value={v.defaultTerms} onChange={set("defaultTerms")} maxLength={6000} />
          </Labelled>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Test Request Form: remind after (days)" hint="If the form is not back after this many days, the quotation person and the HOD are reminded. Empty = no reminder.">
            <Input inputMode="numeric" value={v.trfReminderDays} onChange={set("trfReminderDays")} />
          </Labelled>
          <Labelled label="Test Request Form: terms (foot of the form)" className="sm:col-span-2">
            <textarea className={textareaCls} rows={3} value={v.trfTerms} onChange={set("trfTerms")} maxLength={6000} />
          </Labelled>
        </section>

        <div>
          <Button type="button" onClick={save} disabled={pending || !!problem}>
            <Save aria-hidden /> Save the quotation settings
          </Button>
        </div>
      </div>
    </Panel>
  );
}

/**
 * The witness charge (Issue #112): the percentage of the basic amount ACDRI adds when a test is witnessed, and what it is taken on. Only a person who
 * holds quotes.witness (the Admin role) changes it, and every change needs a one-line reason, which is kept in the History. Everyone else sees the
 * values and no way to change them.
 */
export function WitnessCharges({ data }: { data: QuoteSettingsData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const w = data.witness;
  const [pct, setPct] = useState(w.pct);
  const [base, setBase] = useState<string>(w.base);
  const [reason, setReason] = useState("");
  const problem = witnessPctProblem(pct);
  const changed = pct.trim() !== w.pct || base !== w.base;
  const save = () =>
    start(async () => {
      const r = await saveWitnessSettingsAction({ pct, base, reason });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Saved. The change and your reason are in the History.");
      setReason("");
      router.refresh();
    });
  return (
    <Panel title="Witness charges">
      <p className="mb-3 text-sm text-muted-foreground">
        When a test is witnessed, a quotation can add this charge as its own line, with the same tax and SAC code as the other lines. A saved quotation keeps the percentage it was saved with, even if this changes later.
      </p>
      {w.canChange ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Witness charge (% of the basic amount)" hint="Leave empty if there is no witness charge yet: it cannot be added to a quotation then.">
              <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} maxLength={8} aria-invalid={!!problem} aria-label="Witness charge percentage" />
            </Labelled>
            <Labelled label="Taken on">
              <select className={selectCls} value={base} onChange={(e) => setBase(e.target.value)} aria-label="Witness charge is taken on">
                {WITNESS_BASES.map((b) => (
                  <option key={b} value={b}>
                    {WITNESS_BASE_LABEL[b]}
                  </option>
                ))}
              </select>
            </Labelled>
          </div>
          {problem ? <p role="alert" className="text-sm text-red-700">{problem}</p> : null}
          <Labelled label="Why are you changing it? *" hint="One line. It is kept in the History with the old and the new value.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} aria-label="Reason for the change" />
          </Labelled>
          <div>
            <Button type="button" onClick={save} disabled={pending || !!problem || !changed || reason.trim().length < 5 || !isWitnessBase(base)}>
              <Save className="size-4" aria-hidden />
              <span>Save witness charge</span>
            </Button>
          </div>
        </div>
      ) : (
        <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          <dt>Witness charge</dt>
          <dd className="text-right">{w.pct === "" ? "not set" : `${w.pct}% of the basic amount`}</dd>
          <dt>Taken on</dt>
          <dd className="text-right">{WITNESS_BASE_LABEL[isWitnessBase(w.base) ? w.base : "AFTER_DISCOUNT"]}</dd>
        </dl>
      )}
      {!w.canChange ? <p className="mt-3 text-sm text-muted-foreground">Only an Admin changes these. You can see them here.</p> : null}
    </Panel>
  );
}

/**
 * Read only: the facilities in use that still have no MSME rate, and the ones that still have no unit, with the Rate Card line as a suggestion
 * where exactly one line has the same department and name. Nothing on this list saves or changes anything: the boxes are in the list below.
 */
export function FacilitiesToComplete({ data }: { data: QuoteSettingsData }) {
  const { noMsme, noUnit } = data.gaps;
  const group = (title: string, rows: QuoteSettingsData["gaps"]["noMsme"], empty: string) => (
    <section aria-label={title}>
      <h3 className="font-semibold">
        {title}: <span data-testid={`count-${title}`}>{rows.length}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {rows.map((f: FacilityGap & { deptName: string }) => (
            <li key={f.id} className="rounded-lg border p-3 text-sm">
              <span className="font-medium">{f.name}</span> <span className="text-muted-foreground">({f.deptName})</span>
              {f.suggestion ? (
                <p className="mt-1 text-muted-foreground">
                  Rate Card suggestion (one line has this department and name): MSME rate {formatINR(f.suggestion.rateMsmePaise)}, {unitOf(f.suggestion.unitCode).per}. Its OEM rate there is {formatINR(f.suggestion.rateOemPaise)}
                  {f.ownOemPaise != null ? `; this facility's OEM rate is ${formatINR(f.ownOemPaise)}` : "; this facility has no OEM rate"}.
                </p>
              ) : (
                <p className="mt-1 text-muted-foreground">No single Rate Card line has this department and name, so there is no suggestion.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <Panel title="Facilities to complete">
      <p className="mb-4 text-sm text-muted-foreground">
        Only facilities marked In use are counted. A facility with no MSME rate cannot give an MSME customer a list rate, and one with no unit is read as per hour. This list only shows; to fill a facility in, use its boxes in the list below.
      </p>
      <div className="flex flex-col gap-6">
        {group("Facilities with no MSME rate", noMsme, "None. Every facility in use has an MSME rate.")}
        {group("Facilities with no unit", noUnit, "None. Every facility in use has a unit.")}
      </div>
    </Panel>
  );
}

function Facilities({ data }: { data: QuoteSettingsData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  type Draft = { rate: string; rateMsme: string; unitCode: string; active: boolean; name: string };
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  type Add = { name: string; rate: string; rateMsme: string; unitCode: string };
  const [adds, setAdds] = useState<Record<string, Add>>({});
  const setAdd = (code: string, patch: Partial<Add>) => setAdds((o) => ({ ...o, [code]: { ...(o[code] ?? { name: "", rate: "", rateMsme: "", unitCode: "" }), ...patch } }));
  const save = (deptCode: string, f: { id?: string; name: string; rate: string; rateMsme: string; unitCode: string; active: boolean }, done?: () => void) =>
    start(async () => {
      const r = await saveFacilityAction({ id: f.id ?? null, deptCode, name: f.name, rate: f.rate, rateMsme: f.rateMsme, unitCode: f.unitCode, active: f.active });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Facility saved.");
      done?.();
      router.refresh();
    });
  return (
    <Panel title="Facilities and rate per unit">
      <p className="mb-4 text-sm text-muted-foreground">
        The list each department chooses from on a quotation. Each facility has two rates, one for MSME customers and one for OEM, Tier 1 and Tier 2 customers, both for the unit chosen on its line (per hour, per sample, per cc and so on). Leave a rate empty until ACDRI gives it: staff then type the rate by hand.
      </p>
      <div className="flex flex-col gap-5">
        {data.depts.map((d) => (
          <section key={d.code} className="rounded-xl border p-4">
            <h3 className="mb-2 font-semibold">
              {d.name} <span className="text-sm font-normal text-muted-foreground">({d.code})</span>
            </h3>
            {d.facilities.length === 0 ? <p className="mb-2 text-sm text-muted-foreground">No facility yet.</p> : null}
            <ul className="flex flex-col gap-2">
              {d.facilities.map((f) => {
                const cur: Draft = drafts[f.id] ?? { rate: f.rate, rateMsme: f.rateMsme, unitCode: f.unitCode, active: f.active, name: f.name };
                const dirty = cur.rate !== f.rate || cur.rateMsme !== f.rateMsme || cur.unitCode !== f.unitCode || cur.active !== f.active || cur.name !== f.name;
                const per = unitOf(cur.unitCode).per;
                return (
                  <li key={f.id} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_1.3fr_auto_auto]">
                    <Input aria-label={`Facility name, ${f.name}`} value={cur.name} onChange={(e) => setDrafts((o) => ({ ...o, [f.id]: { ...cur, name: e.target.value } }))} maxLength={200} />
                    <Input aria-label={`MSME rate ${per}, ${f.name}`} inputMode="decimal" placeholder={`MSME rate ${per} (Rs)`} value={cur.rateMsme} onChange={(e) => setDrafts((o) => ({ ...o, [f.id]: { ...cur, rateMsme: e.target.value } }))} />
                    <Input aria-label={`OEM rate ${per}, ${f.name}`} inputMode="decimal" placeholder={`OEM rate ${per} (Rs)`} value={cur.rate} onChange={(e) => setDrafts((o) => ({ ...o, [f.id]: { ...cur, rate: e.target.value } }))} />
                    <select aria-label={`Unit of the rates, ${f.name}`} className={selectCls} value={cur.unitCode} onChange={(e) => setDrafts((o) => ({ ...o, [f.id]: { ...cur, unitCode: e.target.value } }))}>
                      <option value="">{QUOTE_UNITS[DEFAULT_QUOTE_UNIT].per} (not set)</option>
                      {QUOTE_UNIT_CODES.map((c) => (
                        <option key={c} value={c}>
                          {QUOTE_UNITS[c].per}
                        </option>
                      ))}
                    </select>
                    <label className="flex h-11 items-center gap-2">
                      <Checkbox checked={cur.active} onCheckedChange={(c) => setDrafts((o) => ({ ...o, [f.id]: { ...cur, active: !!c } }))} aria-label={`In use, ${f.name}`} />
                      <span className="text-sm">In use</span>
                    </label>
                    <Button type="button" variant="outline" size="sm" disabled={!dirty || pending} onClick={() => save(d.code, { id: f.id, ...cur }, () => setDrafts((o) => { const n = { ...o }; delete n[f.id]; return n; }))}>
                      Save
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_1.3fr_auto]">
              <Input aria-label={`New facility in ${d.name}`} placeholder="New facility" value={adds[d.code]?.name ?? ""} onChange={(e) => setAdd(d.code, { name: e.target.value })} maxLength={200} />
              <Input aria-label={`MSME rate of the new facility in ${d.name}`} inputMode="decimal" placeholder="MSME rate (Rs), optional" value={adds[d.code]?.rateMsme ?? ""} onChange={(e) => setAdd(d.code, { rateMsme: e.target.value })} />
              <Input aria-label={`OEM rate of the new facility in ${d.name}`} inputMode="decimal" placeholder="OEM rate (Rs), optional" value={adds[d.code]?.rate ?? ""} onChange={(e) => setAdd(d.code, { rate: e.target.value })} />
              <select aria-label={`Unit of the new facility in ${d.name}`} className={selectCls} value={adds[d.code]?.unitCode ?? ""} onChange={(e) => setAdd(d.code, { unitCode: e.target.value })}>
                <option value="">{QUOTE_UNITS[DEFAULT_QUOTE_UNIT].per} (not set)</option>
                {QUOTE_UNIT_CODES.map((c) => (
                  <option key={c} value={c}>
                    {QUOTE_UNITS[c].per}
                  </option>
                ))}
              </select>
              <Button type="button" variant="outline" size="sm" disabled={pending || (adds[d.code]?.name ?? "").trim().length < 2} onClick={() => save(d.code, { name: adds[d.code]?.name ?? "", rate: adds[d.code]?.rate ?? "", rateMsme: adds[d.code]?.rateMsme ?? "", unitCode: adds[d.code]?.unitCode ?? "", active: true }, () => setAdds((o) => ({ ...o, [d.code]: { name: "", rate: "", rateMsme: "", unitCode: "" } })))}>
                <Plus aria-hidden /> Add
              </Button>
            </div>
          </section>
        ))}
      </div>
    </Panel>
  );
}

function Departments({ data }: { data: QuoteSettingsData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [vals, setVals] = useState(Object.fromEntries(data.depts.map((d) => [d.code, { terms: d.terms, trfIntro: d.trfIntro, trfExtraQuestions: d.trfExtraQuestions }])));
  const save = (code: string) =>
    start(async () => {
      const r = await saveDeptQuoteSettingsAction({ deptCode: code, ...vals[code] });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Saved.");
      router.refresh();
    });
  return (
    <Panel title="Terms and Test Request Form wording, per department">
      <p className="mb-4 text-sm text-muted-foreground">Terms and conditions for each department (empty = the standard terms above). The Test Request Form can carry a short introduction and extra questions for the department. Each quotation can still change its own terms.</p>
      <ul className="flex flex-col gap-3">
        {data.depts.map((d) => (
          <li key={d.code} className="rounded-xl border">
            <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left font-semibold" aria-expanded={open === d.code} onClick={() => setOpen(open === d.code ? null : d.code)}>
              <span>
                {d.name} <span className="text-sm font-normal text-muted-foreground">({d.code})</span>
              </span>
              <span className="text-sm font-normal text-muted-foreground">{open === d.code ? "Hide" : "Edit"}</span>
            </button>
            {open === d.code ? (
              <div className="flex flex-col gap-3 border-t p-4">
                <Labelled label="Terms and conditions">
                  <textarea className={textareaCls} rows={6} value={vals[d.code].terms} onChange={(e) => setVals((o) => ({ ...o, [d.code]: { ...o[d.code], terms: e.target.value } }))} maxLength={6000} />
                </Labelled>
                <Labelled label="Test Request Form: short introduction">
                  <Input value={vals[d.code].trfIntro} onChange={(e) => setVals((o) => ({ ...o, [d.code]: { ...o[d.code], trfIntro: e.target.value } }))} maxLength={1000} />
                </Labelled>
                <Labelled label="Test Request Form: extra questions (one per line)">
                  <textarea className={textareaCls} rows={3} value={vals[d.code].trfExtraQuestions} onChange={(e) => setVals((o) => ({ ...o, [d.code]: { ...o[d.code], trfExtraQuestions: e.target.value } }))} maxLength={3000} />
                </Labelled>
                <div>
                  <Button type="button" onClick={() => save(d.code)} disabled={pending}>
                    <Save aria-hidden /> Save {d.code}
                  </Button>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Signoffs({ data, uploadEnv }: { data: QuoteSettingsData; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState(data.signoffs.map((s) => ({ ...s })));
  const save = (i: number) =>
    start(async () => {
      const s = rows[i];
      const r = await saveSignoffAction({ position: s.position, label: s.label, token: s.token, signatureFileId: s.signatureFileId });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Sign-off line saved.");
      router.refresh();
    });
  const fixed = data.signoffMode === "FIXED";
  const saveMode = (mode: SignoffMode) =>
    start(async () => {
      const r = await saveSignoffModeAction({ mode });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Saved.");
      router.refresh();
    });
  const patch = (i: number, p: Partial<(typeof rows)[number]>) => setRows((o) => o.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <Panel title="Sign-off lines">
      <div className="mb-4 max-w-sm">
        <Labelled label="Names to print">
          <select className={selectCls} value={data.signoffMode} disabled={pending} onChange={(e) => saveMode(e.target.value as SignoffMode)} aria-label="Names to print">
            {SIGNOFF_MODES.map((m) => (
              <option key={m} value={m}>
                {SIGNOFF_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {fixed
          ? "The three lines at the foot of every quotation. The name printed is whoever holds the role in Settings > Organisation, or the person who made the quotation. Upload a signature picture (PNG or JPG) to print it above the name."
          : "Only the people who really approved that quotation in the ERP are printed. A line nobody approved is left out, so a quotation that needed no approval shows only who created it. Signature pictures are not printed with this choice."}
      </p>
      <ul className="flex flex-col gap-4">
        {rows.map((s, i) => (
          <li key={s.position} className="rounded-xl border p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Labelled label="Line">
                <Input value={s.label} onChange={(e) => patch(i, { label: e.target.value })} maxLength={60} />
              </Labelled>
              {!fixed ? (
                <p className="self-end text-sm text-muted-foreground">{s.position === 1 ? "Prints the person who made the quotation." : s.position === 2 ? "Prints whoever gave the first approval." : "Prints whoever gave the final approval."}</p>
              ) : (
              <Labelled label="Role" hint={s.holders ? `Today: ${s.holders}` : "Nobody holds this role yet."}>
                <select className={selectCls} value={s.token} onChange={(e) => patch(i, { token: e.target.value })} aria-label={`Role for ${s.label}`}>
                  {[...new Set([...ROLE_TOKENS, s.token])].map((t) => (
                    <option key={t} value={t}>
                      {t === MAKER_TOKEN ? MAKER_LABEL : tokenLabel(t)}
                    </option>
                  ))}
                </select>
              </Labelled>
              )}
            </div>
            {fixed ? <div className="mt-3">
              <p className="mb-1 font-medium">Signature picture</p>
              {s.token === MAKER_TOKEN ? <p className="mb-1 text-sm text-muted-foreground">Not printed on this line: the person differs from quotation to quotation.</p> : null}
              {s.signatureFileId ? (
                <p className="flex flex-wrap items-center gap-3 text-sm">
                  <a className="text-primary underline" href={`/api/files/${s.signatureFileId}`} target="_blank" rel="noreferrer">
                    Signature uploaded
                  </a>
                  <Button type="button" variant="ghost" size="sm" onClick={() => patch(i, { signatureFileId: null })}>
                    Remove
                  </Button>
                </p>
              ) : (
                <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => patch(i, { signatureFileId: f[0]?.id ?? null })} id={`signature-${s.position}`} />
              )}
            </div> : null}
            <div className="mt-3">
              <Button type="button" onClick={() => save(i)} disabled={pending}>
                <Save aria-hidden /> Save this line
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
