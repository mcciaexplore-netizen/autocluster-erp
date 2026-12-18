"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Field, type FieldRenderProps } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { saveStaffAction } from "@/lib/payadv/actions/staff";
import type { NamedOption, StaffFormData } from "@/lib/payadv/data/staff";

const NONE = "__none";

/** A drop-down with a "None" choice. Switched-off entries are only there when the person already has them. */
function Choice({ p, value, onChange, options, none = "None", disabled }: { p: FieldRenderProps; value: string; onChange: (v: string) => void; options: NamedOption[]; none?: string; disabled?: boolean }) {
  return (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} disabled={disabled}>
      <SelectTrigger {...p} className="h-11 w-full text-base">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{none}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
            {o.isActive ? "" : " (switched off)"}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StaffForm({ data }: { data: StaffFormData }) {
  const router = useRouter();
  const [v, setV] = useState(data.values);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));

  const save = () =>
    start(async () => {
      setError(null);
      const body = {
        fullName: v.fullName,
        email: v.email,
        departmentId: v.departmentId || null,
        branchId: v.branchId || null,
        designationId: v.designationId || null,
        reportingManagerId: v.reportingManagerId || null,
        firstAuthorityId: v.firstAuthorityId || null,
        secondAuthorityId: v.secondAuthorityId || null,
        isActive: v.isActive,
      };
      let r = await saveStaffAction(data.id, body, false);
      // Deactivating someone open requests depend on: warn, then go ahead only if the person confirms (the original's flow).
      if (!r.ok && r.inProgressCount !== undefined) {
        const yes = await confirm({ title: "Deactivate this staff member?", description: r.message, confirmLabel: "Deactivate anyway", destructive: true });
        if (!yes) return;
        r = await saveStaffAction(data.id, body, true);
      }
      if (!r.ok) {
        setError(r.message);
        return;
      }
      toast.success(data.id ? "Saved." : `${v.fullName.trim()} was added.`);
      router.push("/payment-desk/staff");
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
      {dialog}
      {error ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-medium text-destructive">
          {error}
        </div>
      ) : null}

      <section className="rounded-2xl border bg-card p-4 sm:p-6">
        {data.erpUser ? (
          <p className="mb-4 rounded-xl bg-secondary/50 p-3 text-sm">
            An ERP user: their name, email, department, branch, designation and access are changed in Settings &gt; Users. Here you set their reporting manager and Recommending Authorities.
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full Name" required className="sm:col-span-2">
            {(p) => <Input {...p} value={v.fullName} onChange={(e) => set("fullName", e.target.value)} autoComplete="off" readOnly={data.erpUser} />}
          </Field>
          <Field label="E-mail" optional helper="Drives the request form's 'Your Email' auto-fill and notification delivery." className="sm:col-span-2">
            {(p) => <Input {...p} type="email" value={v.email} onChange={(e) => set("email", e.target.value)} autoComplete="off" readOnly={data.erpUser} />}
          </Field>
          <Field label="Department" optional>
            {(p) => <Choice p={p} value={v.departmentId} onChange={(x) => set("departmentId", x)} options={data.departments} disabled={data.erpUser} />}
          </Field>
          <Field label="Branch" optional>
            {(p) => <Choice p={p} value={v.branchId} onChange={(x) => set("branchId", x)} options={data.branches} disabled={data.erpUser} />}
          </Field>
          <Field label="Designation" optional>
            {(p) => <Choice p={p} value={v.designationId} onChange={(x) => set("designationId", x)} options={data.designations} disabled={data.erpUser} />}
          </Field>
          <Field label="Reporting manager" optional helper="Used by approval levels that go to the reporting manager.">
            {(p) => <Choice p={p} value={v.reportingManagerId} onChange={(x) => set("reportingManagerId", x)} options={data.managers} />}
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-4 sm:p-6">
        <h2 className="mb-1 text-lg font-semibold">Recommending Authorities</h2>
        <p className="mb-4 text-sm text-muted-foreground">Up to two. With one, it is chosen for them on the request form; with two, they choose between them.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First Recommending Authority" optional helper="Pre-selected automatically on the request form when this person submits.">
            {(p) => <Choice p={p} value={v.firstAuthorityId} onChange={(x) => set("firstAuthorityId", x)} options={data.authorities} />}
          </Field>
          <Field label="Second Recommending Authority" optional helper="Optional - offered as an alternative radio option.">
            {(p) => <Choice p={p} value={v.secondAuthorityId} onChange={(x) => set("secondAuthorityId", x)} options={data.authorities.filter((a) => a.id !== v.firstAuthorityId)} />}
          </Field>
        </div>
      </section>

      <label className="flex items-start gap-3 rounded-xl border bg-card p-4">
        <Switch checked={v.isActive} onCheckedChange={(on) => set("isActive", on)} className="mt-0.5" disabled={data.erpUser} />
        <span>
          <span className="block font-medium">Active</span>
          <span className="block text-sm text-muted-foreground">Switched-off staff are not offered on the request forms. Their past requests are not affected.</span>
        </span>
      </label>

      <div className="flex flex-wrap justify-end gap-3 border-t pt-6">
        <Button type="button" variant="outline" size="lg" onClick={() => router.push("/payment-desk/staff")} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {data.id ? "Save Changes" : "Create Staff Member"}
        </Button>
      </div>
    </form>
  );
}
