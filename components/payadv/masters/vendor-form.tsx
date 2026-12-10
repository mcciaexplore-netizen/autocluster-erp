"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveVendorAction } from "@/lib/payadv/actions/vendors";

export interface VendorFormValues {
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  address: string;
  email: string;
  gstin: string;
  udyamNumber: string;
  isMsme: boolean;
  isActive: boolean;
}

export const EMPTY_VENDOR: VendorFormValues = { companyName: "", contactPerson: "", contactPhone: "", address: "", email: "", gstin: "", udyamNumber: "", isMsme: false, isActive: true };

/** The vendor form: company name, contact person / phone, address, email, GSTIN, Udyam, MSME and Active (the original's fields and order). */
export function VendorForm({ vendorId, initial }: { vendorId?: string; initial?: VendorFormValues }) {
  const router = useRouter();
  const [v, setV] = useState(initial ?? EMPTY_VENDOR);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof VendorFormValues>(k: K, val: VendorFormValues[K]) => setV((x) => ({ ...x, [k]: val }));

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveVendorAction(vendorId ?? null, v);
      if (!r.ok) return void setError(r.message);
      toast.success(vendorId ? "Saved." : `${v.companyName.trim()} was added.`);
      router.push("/payment-desk/vendors");
      router.refresh();
    });

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      {error ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-medium text-destructive">
          {error}
        </div>
      ) : null}
      <section className="rounded-2xl border bg-card p-4 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company Name" required className="sm:col-span-2">
            {(p) => <Input {...p} value={v.companyName} onChange={(e) => set("companyName", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Contact Person" optional>
            {(p) => <Input {...p} value={v.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Contact Phone" optional helper="10 digits, e.g. 98220 12345 (written without spaces)">
            {(p) => <Input {...p} value={v.contactPhone} onChange={(e) => set("contactPhone", e.target.value)} inputMode="tel" autoComplete="off" />}
          </Field>
          <Field label="Address" optional className="sm:col-span-2">
            {(p) => <Input {...p} value={v.address} onChange={(e) => set("address", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="E-mail" optional>
            {(p) => <Input {...p} type="email" value={v.email} onChange={(e) => set("email", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="GSTIN" optional helper="15 characters, e.g. 27AAAPL1234C1ZV">
            {(p) => <Input {...p} value={v.gstin} onChange={(e) => set("gstin", e.target.value)} autoComplete="off" className="uppercase" />}
          </Field>
          <Field label="Udyam / MSME No." optional>
            {(p) => <Input {...p} value={v.udyamNumber} onChange={(e) => set("udyamNumber", e.target.value)} autoComplete="off" />}
          </Field>
        </div>
        <div className="mt-5 flex flex-wrap gap-6">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={v.isMsme} onChange={(e) => set("isMsme", e.target.checked)} className="size-4" />
            MSME
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={v.isActive} onChange={(e) => set("isActive", e.target.checked)} className="size-4" />
            Active
          </label>
        </div>
      </section>
      <div className="flex flex-wrap justify-end gap-3 border-t pt-6">
        <Button type="button" variant="outline" size="lg" onClick={() => router.push("/payment-desk/vendors")} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {vendorId ? "Save Changes" : "Create Vendor"}
        </Button>
      </div>
    </form>
  );
}
