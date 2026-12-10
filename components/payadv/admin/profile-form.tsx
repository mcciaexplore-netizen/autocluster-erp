"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { saveOrgProfileAction } from "@/lib/payadv/actions/organisation";

export type ProfileValues = { name: string; address: string; email: string; phone: string; gstin: string; letterheadTitle: string; formNumber: string; logoUrl: string };

const orNull = (s: string) => s.trim() || null;

/** The organisation's details, as printed on the PDFs. The short code is shown but can't be changed. */
export function ProfileForm({ initial, code }: { initial: ProfileValues; code: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const set = <K extends keyof ProfileValues>(k: K, val: ProfileValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const logoOk = /^https:\/\/\S+$/i.test(v.logoUrl.trim());

  const save = () =>
    start(async () => {
      const r = await saveOrgProfileAction({ name: v.name, address: v.address, email: orNull(v.email), phone: orNull(v.phone), gstin: orNull(v.gstin), letterheadTitle: orNull(v.letterheadTitle), formNumber: orNull(v.formNumber), logoUrl: orNull(v.logoUrl) });
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.changes.length ? "Saved." : "Nothing was changed.");
      router.refresh();
    });

  return (
    <Panel title="Organisation details" description="Shown on the PDFs and in emails.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required>
          {(p) => <Input {...p} value={v.name} onChange={(e) => set("name", e.target.value)} autoComplete="off" />}
        </Field>
        <Field label="Short code" helper="Part of every number, e.g. ACME/2026-27/0001. It can't be changed, because numbers already issued contain it.">
          {(p) => <Input {...p} value={code} disabled className="font-mono" />}
        </Field>
        <Field label="Address" optional className="sm:col-span-2">
          {(p) => <Textarea {...p} rows={2} value={v.address} onChange={(e) => set("address", e.target.value)} />}
        </Field>
        <Field label="Email" optional>
          {(p) => <Input {...p} type="email" value={v.email} onChange={(e) => set("email", e.target.value)} />}
        </Field>
        <Field label="Phone" optional>
          {(p) => <Input {...p} value={v.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" />}
        </Field>
        <Field label="GSTIN" optional helper="15 letters and digits.">
          {(p) => <Input {...p} value={v.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} maxLength={15} className="font-mono uppercase" />}
        </Field>
        <Field label="Form number" optional helper="The paper form number printed on the Payment Advice PDF, if you have one.">
          {(p) => <Input {...p} value={v.formNumber} onChange={(e) => set("formNumber", e.target.value)} />}
        </Field>
        <Field label="Letterhead title" optional helper="The heading printed on the PDFs, e.g. your full legal name. Leave empty to use the name above." className="sm:col-span-2">
          {(p) => <Input {...p} value={v.letterheadTitle} onChange={(e) => set("letterheadTitle", e.target.value)} />}
        </Field>
        <Field label="Logo address" optional helper="The web address of your logo picture, starting with https://. Leave empty to print no logo." className="sm:col-span-2">
          {(p) => <Input {...p} type="url" value={v.logoUrl} onChange={(e) => set("logoUrl", e.target.value)} placeholder="https://" />}
        </Field>
        {logoOk ? (
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-medium">Logo preview</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={v.logoUrl.trim()} alt="Your logo" className="max-h-20 max-w-60 rounded-lg border bg-white p-2" />
          </div>
        ) : null}
      </div>
      <div className="mt-5">
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save details
        </Button>
      </div>
    </Panel>
  );
}
