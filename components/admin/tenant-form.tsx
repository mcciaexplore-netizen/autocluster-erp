"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveTenantAction } from "@/lib/actions/admin-tenants";
import { ADM_LIMIT } from "@/lib/admin/rules";
import type { TenantView } from "@/lib/admin/views";

/** Add a tenant, or change their details: the company's name, who to ask for, phone, email, PAN, GSTIN and address. */
export function TenantForm({ tenant }: { tenant: TenantView | null }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: tenant?.name ?? "", contactName: tenant?.contactName ?? "", phone: tenant?.phone ?? "", email: tenant?.email ?? "", pan: tenant?.pan ?? "", gstin: tenant?.gstin ?? "", address: tenant?.address ?? "" });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v, x: string) => setV((p) => ({ ...p, [k]: x }));
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <Link href={tenant ? `/admin/tenants/${tenant.id}` : "/admin/tenants"} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← {tenant ? "Back to the tenant" : "All tenants"}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{tenant ? "Change the details" : "Add a tenant"}</h1>
        <p className="text-muted-foreground">The company that rents a space. The agreement for a space is added on the tenant&apos;s page.</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!v.name.trim()) return setError("Please enter the company's name.");
          setError(null);
          run(() => saveTenantAction({ id: tenant?.id, ...v }), tenant ? "Details saved" : "Tenant added", (r) => router.push(`/admin/tenants/${r.id}`));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name" required>
            {(p) => <input {...p} value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={ADM_LIMIT.name} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="Contact person" optional>
            {(p) => <input {...p} value={v.contactName} onChange={(e) => set("contactName", e.target.value)} maxLength={ADM_LIMIT.short} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="Phone" optional helper="For example 98220 12345">
            {(p) => <input {...p} value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={ADM_LIMIT.contact} inputMode="tel" className={fieldCls} />}
          </Field>
          <Field label="Email" optional>
            {(p) => <input {...p} type="email" value={v.email} onChange={(e) => set("email", e.target.value)} maxLength={ADM_LIMIT.contact} className={fieldCls} />}
          </Field>
          <Field label="PAN" optional helper="10 characters, for example AAAAA0000A">
            {(p) => <input {...p} value={v.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} maxLength={ADM_LIMIT.id} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="GSTIN" optional helper="15 characters">
            {(p) => <input {...p} value={v.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} maxLength={ADM_LIMIT.id} className={fieldCls} autoComplete="off" />}
          </Field>
        </div>
        <Field label="Address" optional>
          {(p) => <Textarea {...p} value={v.address} onChange={(e) => set("address", e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
        </Field>
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild variant="outline">
            <Link href={tenant ? `/admin/tenants/${tenant.id}` : "/admin/tenants"}>Cancel</Link>
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : tenant ? "Save the details" : "Add the tenant"}
          </Button>
        </div>
      </form>
    </div>
  );
}
