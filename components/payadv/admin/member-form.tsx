"use client";

import { Check, Loader2, Save } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { NativeSelect, Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TempPasswordDialog } from "@/components/users/user-form";
import type { MemberFormOptions } from "@/db/payadv/members-writer";
import { roleNeedsAuthorityLink } from "@/lib/payadv/admin/members";
import { addMemberAction, saveMemberAction } from "@/lib/payadv/actions/members";
import { cn } from "@/lib/utils";

export type MemberFormValues = {
  name: string;
  email: string;
  mobile: string;
  roleIds: string[];
  /** roleId -> branch / department name */
  scopes: Record<string, string>;
  employeeId: string;
  authorityId: string;
};

export const EMPTY_MEMBER: MemberFormValues = { name: "", email: "", mobile: "", roleIds: [], scopes: {}, employeeId: "", authorityId: "" };

/** Add a person (new sign-in, temporary password shown once) or change an existing person's roles and links. */
export function MemberForm({ options, initial, memberId, ownSignIn = true }: { options: MemberFormOptions; initial: MemberFormValues; memberId: string | null; ownSignIn?: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const [temp, setTemp] = useState<{ password: string; name: string } | null>(null);
  const set = <K extends keyof MemberFormValues>(k: K, val: MemberFormValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const toggleRole = (id: string) => setV((x) => ({ ...x, roleIds: x.roleIds.includes(id) ? x.roleIds.filter((r) => r !== id) : [...x.roleIds, id] }));

  const chosen = options.roles.filter((r) => v.roleIds.includes(r.id));
  const needsAuthority = chosen.some(roleNeedsAuthorityLink);
  // Choices: the active ones, plus whatever the person already has (even if switched off since).
  const pick = <T extends { name: string; isActive: boolean }>(rows: T[], current: string | undefined) => rows.filter((r) => r.isActive || r.name === current);
  const editable = !memberId || ownSignIn;

  const save = () =>
    start(async () => {
      const scopes = Object.fromEntries(chosen.filter((r) => r.dashboardScope).map((r) => [r.id, v.scopes[r.id] ?? ""]));
      const links = { roleIds: v.roleIds, employeeId: v.employeeId || null, authorityId: v.authorityId || null, scopes };
      if (!memberId) {
        const r = await addMemberAction({ name: v.name, email: v.email, mobile: v.mobile.trim() || null, ...links });
        if (!r.ok) return void toast.error(r.message);
        toast.success(`${r.data.name} was added.`);
        setTemp({ password: r.data.tempPassword, name: r.data.name });
        return;
      }
      const r = await saveMemberAction(memberId, { ...(ownSignIn ? { name: v.name, email: v.email, mobile: v.mobile.trim() || null } : {}), ...links });
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.changes.length ? "Saved. Roles apply on their next click." : "Nothing was changed.");
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-6">
      <TempPasswordDialog
        name={temp?.name ?? ""}
        password={temp?.password ?? null}
        onClose={() => {
          setTemp(null);
          router.push("/settings/payment-desk/members");
        }}
      />

      <Panel title="The person">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required>
            {(p) => <Input {...p} value={v.name} disabled={!editable} onChange={(e) => set("name", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Email" required helper={memberId ? "They sign in with this." : "They sign in with this. It must not be used by anyone else in the ERP."}>
            {(p) => <Input {...p} type="email" value={v.email} disabled={!editable} onChange={(e) => set("email", e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Mobile" optional helper="10-digit Indian mobile, e.g. 98220 12345">
            {(p) => <Input {...p} value={v.mobile} disabled={!editable} onChange={(e) => set("mobile", e.target.value)} inputMode="tel" />}
          </Field>
        </div>
        {!editable ? <p className="mt-3 text-sm text-muted-foreground">This person&apos;s sign-in is also used outside this organisation, so only they can change their name, email or mobile. You can still change their roles and links.</p> : null}
        {!memberId ? <p className="mt-3 text-sm text-muted-foreground">They get a temporary password, shown once after you add them. They choose their own when they first sign in.</p> : null}
      </Panel>

      <Panel title="Roles" description="Choose one or more. What the person can do adds up.">
        <div className="grid gap-3 sm:grid-cols-2">
          {options.roles.map((r) => {
            const on = v.roleIds.includes(r.id);
            const scopeRows = r.dashboardScope === "branch" ? pick(options.branches, v.scopes[r.id]) : pick(options.departments, v.scopes[r.id]);
            return (
              <div key={r.id} className={cn("rounded-xl border-2 p-4 transition", on ? "border-primary bg-secondary" : "hover:border-primary/40")}>
                <label className="flex cursor-pointer gap-3 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring">
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleRole(r.id)} />
                  <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card")} aria-hidden>
                    {on ? <Check className="size-4" /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-primary">{r.name}</span>
                    <span className="block text-sm text-muted-foreground">{r.description}</span>
                  </span>
                </label>
                {on && r.dashboardScope ? (
                  <div className="mt-3 pl-9">
                    <Field label={r.dashboardScope === "branch" ? "Which branch?" : "Which department?"} required>
                      {(p) => (
                        <NativeSelect {...p} value={v.scopes[r.id] ?? ""} onChange={(e) => set("scopes", { ...v.scopes, [r.id]: e.target.value })}>
                          <option value="">Choose...</option>
                          {scopeRows.map((s) => (
                            <option key={s.name} value={s.name}>
                              {s.name}
                              {s.isActive ? "" : " (switched off)"}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </Field>
                    {!scopeRows.length ? (
                      <p className="mt-1 text-sm text-amber-700">
                        There are no {r.dashboardScope === "branch" ? "branches" : "departments"} yet. Add one under{" "}
                        <Link className="font-medium underline" href={`/settings/payment-desk/${r.dashboardScope === "branch" ? "branches" : "departments"}`}>
                          {r.dashboardScope === "branch" ? "Branches" : "Departments"}
                        </Link>{" "}
                        first.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Links" description="Connect the person to your staff roster and, if they recommend requests, to their Recommending Authority.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Staff roster" optional helper="Their department, branch and reporting manager come from the roster when they submit a request.">
            {(p) => (
              <NativeSelect {...p} value={v.employeeId} onChange={(e) => set("employeeId", e.target.value)}>
                <option value="">Not linked</option>
                {options.employees
                  .filter((e) => e.isActive || e.id === v.employeeId)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {e.isActive ? "" : " (switched off)"}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Recommending Authority" required={needsAuthority} optional={!needsAuthority} helper={needsAuthority ? "A role you chose recommends requests, so the person must be linked to an authority." : "Only for people who recommend requests."}>
            {(p) => (
              <NativeSelect {...p} value={v.authorityId} onChange={(e) => set("authorityId", e.target.value)}>
                <option value="">Not linked</option>
                {options.authorities
                  .filter((a) => a.isActive || a.id === v.authorityId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.isExecutive ? " (executive)" : ""}
                      {a.isActive ? "" : " (switched off)"}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
        </div>
      </Panel>

      <div>
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} {memberId ? "Save changes" : "Add person"}
        </Button>
      </div>
    </div>
  );
}
