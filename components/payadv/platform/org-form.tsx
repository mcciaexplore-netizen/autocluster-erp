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
import { TempPasswordDialog } from "@/components/users/user-form";
import { createOrganizationAction, updateOrganizationAction } from "@/lib/payadv/actions/platform";

export type OrgFormValues = { name: string; code: string; address: string; email: string; phone: string; gstin: string; letterheadTitle: string; formNumber: string };
export const EMPTY_ORG: OrgFormValues = { name: "", code: "", address: "", email: "", phone: "", gstin: "", letterheadTitle: "", formNumber: "" };

const orNull = (s: string) => s.trim() || null;

/** Create (with the first administrator) or edit an organisation. The short code can't be changed afterwards. */
export function OrgForm({ orgId, initial }: { orgId: string | null; initial: OrgFormValues }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [admin, setAdmin] = useState({ name: "", email: "", mobile: "" });
  const [pending, start] = useTransition();
  const [temp, setTemp] = useState<{ password: string; name: string; orgId: string } | null>(null);
  const set = <K extends keyof OrgFormValues>(k: K, val: OrgFormValues[K]) => setV((x) => ({ ...x, [k]: val }));

  const save = () =>
    start(async () => {
      const org = { name: v.name, address: v.address, email: orNull(v.email), phone: orNull(v.phone), gstin: orNull(v.gstin), letterheadTitle: orNull(v.letterheadTitle), formNumber: orNull(v.formNumber) };
      if (orgId) {
        const r = await updateOrganizationAction(orgId, org);
        if (!r.ok) return void toast.error(r.message);
        toast.success("Saved.");
        router.refresh();
        return;
      }
      const r = await createOrganizationAction({ org: { ...org, code: v.code }, admin: { name: admin.name, email: admin.email, mobile: orNull(admin.mobile) } });
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${r.data.orgName} was created.`);
      setTemp({ password: r.data.tempPassword, name: r.data.adminName, orgId: r.data.orgId });
    });

  return (
    <div className="flex flex-col gap-6">
      <TempPasswordDialog
        name={temp?.name ?? ""}
        password={temp?.password ?? null}
        onClose={() => {
          const to = temp?.orgId;
          setTemp(null);
          if (to) router.push(`/payment-desk/platform/${to}`);
        }}
      />
      <Panel title="The organisation">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required>
            {(p) => <Input {...p} value={v.name} onChange={(e) => set("name", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Short code" required={!orgId} helper={orgId ? "The code is part of every number already issued, so it can't be changed." : "2 to 12 letters or digits, e.g. ACME. It becomes part of every number: ACME/2026-27/0001."}>
            {(p) => <Input {...p} value={v.code} disabled={!!orgId} onChange={(e) => set("code", e.target.value.toUpperCase())} maxLength={12} autoComplete="off" className="font-mono uppercase" />}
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
          <Field label="Form number" optional helper="The paper form number printed on the Payment Advice PDF, if there is one.">
            {(p) => <Input {...p} value={v.formNumber} onChange={(e) => set("formNumber", e.target.value)} />}
          </Field>
          <Field label="Letterhead title" optional helper="The heading printed on the PDFs, e.g. the full legal name. Leave empty to use the name." className="sm:col-span-2">
            {(p) => <Input {...p} value={v.letterheadTitle} onChange={(e) => set("letterheadTitle", e.target.value)} />}
          </Field>
        </div>
      </Panel>

      {!orgId ? (
        <Panel title="The first administrator" description="They get a temporary password (shown once, here) and set up everything else: people, roles, departments and workflows.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required>
              {(p) => <Input {...p} value={admin.name} onChange={(e) => setAdmin((a) => ({ ...a, name: e.target.value }))} autoComplete="off" />}
            </Field>
            <Field label="Email" required helper="They sign in with this. It must not be used by anyone else in the ERP.">
              {(p) => <Input {...p} type="email" value={admin.email} onChange={(e) => setAdmin((a) => ({ ...a, email: e.target.value }))} autoComplete="off" />}
            </Field>
            <Field label="Mobile" optional helper="10-digit Indian mobile, e.g. 98220 12345">
              {(p) => <Input {...p} value={admin.mobile} onChange={(e) => setAdmin((a) => ({ ...a, mobile: e.target.value }))} inputMode="tel" />}
            </Field>
          </div>
        </Panel>
      ) : null}

      <div>
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {orgId ? "Save changes" : "Create organisation"}
        </Button>
      </div>
    </div>
  );
}
