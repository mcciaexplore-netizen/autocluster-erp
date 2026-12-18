"use client";

import { KeyRound, Loader2, Plus, Power } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Field } from "@/components/forms/field";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TempPasswordDialog } from "@/components/users/user-form";
import { addOrganizationAdminAction, resetOrganizationAdminPasswordAction, setOrganizationActiveAction } from "@/lib/payadv/actions/platform";

/** Switch the whole organisation off (nobody in it can open the Payment Desk; nothing is deleted) or back on. */
export function OrgActiveButton({ orgId, name, isActive }: { orgId: string; name: string; isActive: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  return (
    <>
      {dialog}
      <Button
        variant="outline"
        className={isActive ? "text-destructive" : undefined}
        disabled={pending}
        onClick={async () => {
          if (isActive && !(await confirm({ title: `Switch off ${name}?`, description: "Nobody in this organisation will be able to open the Payment Desk until you switch it on again. Nothing is deleted.", confirmLabel: "Switch off", destructive: true }))) return;
          start(async () => {
            const r = await setOrganizationActiveAction(orgId, !isActive);
            if (!r.ok) return void toast.error(r.message);
            toast.success(isActive ? `${name} is switched off.` : `${name} is switched on.`);
            router.refresh();
          });
        }}
      >
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Power aria-hidden />} {isActive ? "Switch off" : "Switch on"}
      </Button>
    </>
  );
}

/** A new temporary password for one administrator, shown once. */
export function ResetAdminPasswordButton({ orgId, memberId, name }: { orgId: string; memberId: string; name: string }) {
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [temp, setTemp] = useState<string | null>(null);
  return (
    <>
      {dialog}
      <TempPasswordDialog name={name} password={temp} onClose={() => setTemp(null)} />
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={async () => {
          if (!(await confirm({ title: `Reset ${name}'s password?`, description: "They'll get a new temporary password and be signed out of all devices.", confirmLabel: "Reset password" }))) return;
          start(async () => {
            const r = await resetOrganizationAdminPasswordAction(orgId, memberId);
            if (!r.ok) return void toast.error(r.message);
            setTemp(r.data.tempPassword);
          });
        }}
      >
        <KeyRound aria-hidden /> Reset password
      </Button>
    </>
  );
}

/** Another administrator for this organisation. */
export function AddAdminForm({ orgId }: { orgId: string }) {
  const router = useRouter();
  const [v, setV] = useState({ name: "", email: "", mobile: "" });
  const [pending, start] = useTransition();
  const [temp, setTemp] = useState<{ password: string; name: string } | null>(null);
  return (
    <Panel title="Add an administrator" description="Another person who can set up this organisation: people, roles, departments and workflows. They get a temporary password, shown once.">
      <TempPasswordDialog
        name={temp?.name ?? ""}
        password={temp?.password ?? null}
        onClose={() => {
          setTemp(null);
          router.refresh();
        }}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Full name" required>
          {(p) => <Input {...p} value={v.name} onChange={(e) => setV((x) => ({ ...x, name: e.target.value }))} autoComplete="off" />}
        </Field>
        <Field label="Email" required>
          {(p) => <Input {...p} type="email" value={v.email} onChange={(e) => setV((x) => ({ ...x, email: e.target.value }))} autoComplete="off" />}
        </Field>
        <Field label="Mobile" optional>
          {(p) => <Input {...p} value={v.mobile} onChange={(e) => setV((x) => ({ ...x, mobile: e.target.value }))} inputMode="tel" />}
        </Field>
      </div>
      <div className="mt-4">
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await addOrganizationAdminAction(orgId, { name: v.name, email: v.email, mobile: v.mobile.trim() || null });
              if (!r.ok) return void toast.error(r.message);
              toast.success(`${r.data.name} was added.`);
              setV({ name: "", email: "", mobile: "" });
              setTemp({ password: r.data.tempPassword, name: r.data.name });
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add administrator
        </Button>
      </div>
    </Panel>
  );
}
