"use client";

import { Loader2, Save } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { createCompanyAction, updateCompanyAction } from "@/lib/actions/crm-companies";
import { GSTIN_REGEX, INDIAN_STATES, PAN_REGEX, PINCODE_REGEX, udyamProblem, websiteProblem } from "@/lib/india";
import { gstinProblem } from "@/lib/validation/customer";
import { cn } from "@/lib/utils";

export interface CompanyFormValues {
  name: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  stateCode: string;
  country: string;
  pincode: string;
  gst: "" | "yes" | "no";
  gstin: string;
  pan: string;
  udyamNo: string;
  website: string;
  notes: string;
  typeIds: string[];
  tagIds: string[];
}

export const EMPTY_COMPANY: CompanyFormValues = { name: "", addressLine1: "", addressLine2: "", city: "", stateCode: "", country: "India", pincode: "", gst: "", gstin: "", pan: "", udyamNo: "", website: "", notes: "", typeIds: [], tagIds: [] };

type Lists = { types: { id: string; name: string; isActive: boolean }[]; tags: { id: string; name: string; isActive: boolean }[] };

/** Add or edit a company: name, full address with state, country and PIN, GST details, customer types and tags. */
export function CompanyForm({ companyId, initial, lists, onSaved, onCancel }: { companyId?: string; initial: CompanyFormValues; lists: Lists; onSaved: (id: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const set = <K extends keyof CompanyFormValues>(k: K, val: CompanyFormValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const india = v.country.trim().toLowerCase() === "india";
  const errors = {
    name: v.name.trim() ? undefined : "Please enter the company name.",
    state: india && v.stateCode && !INDIAN_STATES.some((s) => s.code === v.stateCode) ? "Please choose the state from the list." : undefined,
    pincode: india && v.pincode.trim() && !PINCODE_REGEX.test(v.pincode.trim()) ? "The PIN code should have 6 digits, e.g. 411019." : undefined,
    gstin: v.gst === "yes" ? (gstinProblem(v.gstin.trim().toUpperCase()) ?? undefined) : v.gst === "" && v.gstin.trim() && !GSTIN_REGEX.test(v.gstin.trim().toUpperCase()) ? "This GST number doesn't look right." : undefined,
    pan: v.pan.trim() && !PAN_REGEX.test(v.pan.trim().toUpperCase()) ? "The PAN has 10 characters, e.g. AABCU9603R." : undefined,
    website: websiteProblem(v.website) ?? undefined,
    udyamNo: udyamProblem(v.udyamNo) ?? undefined,
  };
  const bad = Object.values(errors).some(Boolean);
  const toggle = (k: "typeIds" | "tagIds", id: string) => set(k, v[k].includes(id) ? v[k].filter((x) => x !== id) : [...v[k], id]);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setTouched(true);
    if (bad) return void toast.error("Some details need a second look. Please check the fields marked in red.");
    start(async () => {
      // Changing a company needs a reason (kept in its history); adding one does not.
      const reason = companyId ? await askReason({ title: `Why are you changing ${initial.name || "this company"}?`, description: "Every change needs a reason. It is kept in the history.", confirmLabel: "Save changes" }) : null;
      if (companyId && !reason) return;
      const body = {
        name: v.name,
        addressLine1: v.addressLine1,
        addressLine2: v.addressLine2,
        city: v.city,
        stateCode: v.stateCode || null,
        country: v.country,
        pincode: v.pincode,
        gstRegistered: v.gst === "" ? null : v.gst === "yes",
        gstin: v.gst === "yes" ? v.gstin : null,
        pan: v.pan,
        udyamNo: v.udyamNo,
        website: v.website,
        notes: v.notes,
        typeIds: v.typeIds,
        tagIds: v.tagIds,
      };
      const r = companyId ? await updateCompanyAction(companyId, body, reason!) : await createCompanyAction(body);
      if (!r.ok) return void toast.error(r.message);
      toast.success(companyId ? "Company saved" : "Company added");
      onSaved(companyId ?? (r.data as { id: string }).id);
    });
  };

  const chip = (on: boolean, color = "primary") =>
    cn("inline-flex h-10 items-center rounded-full border px-4 text-sm font-medium", on ? (color === "primary" ? "border-primary bg-primary text-primary-foreground" : "border-violet-600 bg-violet-600 text-white") : "bg-card hover:border-primary/40");

  return (
    <>
    {reasonDialog}
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Field label="Company name" required error={touched ? errors.name : undefined} className="md:col-span-2">
          {(p) => <Input {...p} value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={200} />}
        </Field>
        <Field label="Address line 1" optional>
          {(p) => <Input {...p} value={v.addressLine1} onChange={(e) => set("addressLine1", e.target.value)} maxLength={200} />}
        </Field>
        <Field label="Address line 2" optional>
          {(p) => <Input {...p} value={v.addressLine2} onChange={(e) => set("addressLine2", e.target.value)} maxLength={200} />}
        </Field>
        <Field label="City" optional>
          {(p) => <Input {...p} value={v.city} onChange={(e) => set("city", e.target.value)} maxLength={80} />}
        </Field>
        <Field label="Country" optional>
          {(p) => <Input {...p} value={v.country} onChange={(e) => set("country", e.target.value)} maxLength={60} />}
        </Field>
        {india ? (
          <Field label="State" optional error={touched ? errors.state : undefined}>
            {(p) => (
              <Select value={v.stateCode || "none"} onValueChange={(s) => set("stateCode", s === "none" ? "" : s)}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not chosen</SelectItem>
                  {INDIAN_STATES.map((s) => (
                    <SelectItem key={s.code} value={s.code}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        ) : null}
        <Field label={india ? "PIN code" : "Postal code"} optional error={touched ? errors.pincode : undefined}>
          {(p) => <Input {...p} inputMode={india ? "numeric" : "text"} value={v.pincode} onChange={(e) => set("pincode", e.target.value)} maxLength={12} />}
        </Field>
        <Field label="Website" optional error={touched ? errors.website : undefined}>
          {(p) => <Input {...p} value={v.website} onChange={(e) => set("website", e.target.value)} maxLength={200} />}
        </Field>
        <Field label="Udyam (MSME) registration no." optional error={touched ? errors.udyamNo : undefined}>
          {(p) => <Input {...p} value={v.udyamNo} onChange={(e) => set("udyamNo", e.target.value)} maxLength={40} />}
        </Field>

        <div className="flex flex-col gap-3 rounded-xl border p-3 md:col-span-2">
          <p className="text-base font-medium">GST details</p>
          <div role="group" aria-label="Registered under GST?" className="flex flex-wrap gap-2">
            {([["yes", "GST registered"], ["no", "Not registered"], ["", "Not asked yet"]] as const).map(([k, label]) => (
              <button key={k || "none"} type="button" aria-pressed={v.gst === k} onClick={() => set("gst", k)} className={chip(v.gst === k)}>
                {label}
              </button>
            ))}
          </div>
          {v.gst === "yes" ? (
            <Field label="GST number" required error={touched ? errors.gstin : undefined} helper="15 characters, e.g. 27AABCU9603R1ZM">
              {(p) => <Input {...p} value={v.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} maxLength={15} />}
            </Field>
          ) : null}
          <Field label="PAN" optional error={touched ? errors.pan : undefined}>
            {(p) => <Input {...p} value={v.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} maxLength={10} />}
          </Field>
        </div>

        <div className="flex flex-col gap-2 md:col-span-2">
          <span className="text-base font-medium">Customer type</span>
          <div role="group" aria-label="Customer type" className="flex flex-wrap gap-2">
            {lists.types.filter((t) => t.isActive || v.typeIds.includes(t.id)).map((t) => (
              <button key={t.id} type="button" aria-pressed={v.typeIds.includes(t.id)} onClick={() => toggle("typeIds", t.id)} className={chip(v.typeIds.includes(t.id))}>
                {t.name}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2 md:col-span-2">
          <span className="text-base font-medium">Tags</span>
          <div role="group" aria-label="Tags" className="flex flex-wrap gap-2">
            {lists.tags.filter((t) => t.isActive || v.tagIds.includes(t.id)).map((t) => (
              <button key={t.id} type="button" aria-pressed={v.tagIds.includes(t.id)} onClick={() => toggle("tagIds", t.id)} className={chip(v.tagIds.includes(t.id), "violet")}>
                {t.name}
              </button>
            ))}
          </div>
        </div>
        <Field label="Notes" optional className="md:col-span-2">
          {(p) => <Textarea {...p} rows={3} value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={3000} />}
        </Field>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {companyId ? "Save changes" : "Add company"}
        </Button>
      </div>
    </form>
    </>
  );
}
