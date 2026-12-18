"use client";

import { AlertTriangle, Copy, Loader2, Lock, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Field } from "@/components/forms/field";
import { NativeSelect, Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { copyRoleAction, deleteRoleAction, saveRoleAction } from "@/lib/payadv/actions/roles";
import { SCOPE_LABEL, permissionGroups, roleWarnings } from "@/lib/payadv/admin/roles";

export type RoleFormValues = { name: string; description: string; dashboardScope: "" | "branch" | "department"; permissions: string[] };
export interface RoleHolder {
  memberId: string;
  name: string;
  isActive: boolean;
  scopeValue: string | null;
}

/** Create or change a role: name, what it is for, where its dashboard looks, and permission checkboxes grouped as on the permission list. */
export function RoleForm({ id, initial, isAdminRole = false, holders }: { id: string | null; initial: RoleFormValues; isAdminRole?: boolean; holders?: RoleHolder[] }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const groups = permissionGroups();
  const has = (p: string) => isAdminRole || v.permissions.includes(p);
  const flip = (p: string, on: boolean) => setV((x) => ({ ...x, permissions: on ? [...x.permissions, p] : x.permissions.filter((y) => y !== p) }));
  const warnings = isAdminRole ? [] : roleWarnings(v.permissions, v.dashboardScope || null);

  const save = () =>
    start(async () => {
      const r = await saveRoleAction(id, { name: v.name, description: v.description, permissions: v.permissions, dashboardScope: v.dashboardScope || null });
      if (!r.ok) return void toast.error(r.message);
      toast.success(id ? "Saved. It applies to everyone with this role on their next click." : `Role ${v.name.trim()} was created.`);
      if (!id) router.push(`/settings/payment-desk/roles/${r.data.id}`);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <Panel>
        <div className="grid gap-4">
          <Field label="Role name" required helper={isAdminRole ? "This role can't be renamed." : undefined}>
            {(p) => <Input {...p} value={v.name} maxLength={40} disabled={isAdminRole} onChange={(e) => setV((x) => ({ ...x, name: e.target.value }))} className="max-w-md" />}
          </Field>
          <Field label="What this role is for" optional>
            {(p) => <Textarea {...p} rows={2} maxLength={200} value={v.description} onChange={(e) => setV((x) => ({ ...x, description: e.target.value }))} />}
          </Field>
          <Field label="Whose submissions its dashboard shows" helper="A role that looks at one branch or one department asks, for each person, which one. Only matters for the dashboard permissions below.">
            {(p) => (
              <NativeSelect {...p} value={isAdminRole ? "" : v.dashboardScope} disabled={isAdminRole} onChange={(e) => setV((x) => ({ ...x, dashboardScope: e.target.value as RoleFormValues["dashboardScope"] }))} className="max-w-md">
                <option value="">{SCOPE_LABEL.none}</option>
                <option value="branch">{SCOPE_LABEL.branch}</option>
                <option value="department">{SCOPE_LABEL.department}</option>
              </NativeSelect>
            )}
          </Field>
        </div>
        {isAdminRole ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Lock className="size-4" aria-hidden /> The Organisation Administrator role always keeps every permission, so the organisation can never lock itself out.
          </p>
        ) : null}
      </Panel>

      {warnings.length ? (
        <div className="flex gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="status">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <ul className="flex flex-col gap-1">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {groups.map((g) => (
        <Panel key={g.group} title={g.group}>
          <ul className="divide-y">
            {g.items.map((p) => (
              <li key={p.key}>
                <label className="flex cursor-pointer items-start gap-3 py-3">
                  <Checkbox className="mt-0.5" checked={has(p.key)} disabled={isAdminRole} onCheckedChange={(on) => flip(p.key, on === true)} aria-label={p.label} />
                  <span>{p.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </Panel>
      ))}

      <div className="flex flex-wrap gap-3">
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {id ? "Save role" : "Create role"}
        </Button>
        {id ? (
          <Button
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await copyRoleAction(id);
                if (!r.ok) return void toast.error(r.message);
                toast.success(`Copied as ${r.data.name}.`);
                router.push(`/settings/payment-desk/roles/${r.data.id}`);
              })
            }
          >
            <Copy aria-hidden /> Copy role
          </Button>
        ) : null}
        {id && !isAdminRole ? (
          <Button
            size="lg"
            variant="outline"
            className="text-destructive"
            disabled={pending}
            onClick={async () => {
              if (holders?.length) {
                await confirm({ title: "This role is in use", description: `${holders.length} ${holders.length === 1 ? "person has" : "people have"} this role. Give them another role first.`, infoOnly: true });
                return;
              }
              if (!(await confirm({ title: `Delete role ${initial.name}?`, description: "Nobody has this role, so nothing else changes.", confirmLabel: "Delete role", destructive: true }))) return;
              start(async () => {
                const r = await deleteRoleAction(id);
                if (!r.ok) return void toast.error(r.message);
                toast.success(`Deleted role ${r.data.name}.`);
                router.push("/settings/payment-desk/roles");
              });
            }}
          >
            <Trash2 aria-hidden /> Delete role
          </Button>
        ) : null}
      </div>

      {holders ? (
        <Panel title={`People with this role (${holders.length})`}>
          {holders.length ? (
            <ul className="flex flex-wrap gap-2">
              {holders.map((h) => (
                <li key={h.memberId}>
                  <Link href={`/settings/payment-desk/members/${h.memberId}`} className="inline-block rounded-full border bg-secondary px-3 py-1 text-sm font-medium hover:border-primary/40">
                    {h.name}
                    {h.scopeValue ? ` · ${h.scopeValue}` : ""}
                    {h.isActive ? "" : " (switched off)"}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nobody yet.</p>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
