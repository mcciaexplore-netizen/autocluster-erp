"use client";

import { KeyRound, Power } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { TempPasswordDialog } from "@/components/users/user-form";
import { resetMemberPasswordAction, setMemberActiveAction } from "@/lib/payadv/actions/members";

/** Sign-in: reset the password (only when the sign-in belongs to this organisation alone), and switch the person's access to this organisation off or on. */
export function MemberStatusActions({ memberId, name, isActive, isSelf, canReset }: { memberId: string; name: string; isActive: boolean; isSelf: boolean; canReset: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [temp, setTemp] = useState<string | null>(null);
  return (
    <Panel title="Access" description="Switching a person off only stops them using this organisation. Their sign-in itself is not deleted, and their past requests stay.">
      {dialog}
      <TempPasswordDialog
        name={name}
        password={temp}
        onClose={() => {
          setTemp(null);
          router.refresh();
        }}
      />
      <div className="flex flex-wrap gap-3">
        {canReset && !isSelf ? (
          <Button
            variant="outline"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm({ title: `Reset ${name}'s password?`, description: "They'll get a new temporary password and be signed out of all devices.", confirmLabel: "Reset password" }))) return;
              start(async () => {
                const r = await resetMemberPasswordAction(memberId);
                if (!r.ok) return void toast.error(r.message);
                setTemp(r.data.tempPassword);
              });
            }}
          >
            <KeyRound aria-hidden /> Reset password
          </Button>
        ) : null}
        {isActive ? (
          <Button
            variant="outline"
            className="text-destructive"
            disabled={pending || isSelf}
            title={isSelf ? "You can't switch off your own access" : undefined}
            onClick={async () => {
              if (!(await confirm({ title: `Switch off ${name}?`, description: "They won't be able to use this organisation's Payment Desk until you switch them on again.", confirmLabel: "Switch off", destructive: true }))) return;
              start(async () => {
                const r = await setMemberActiveAction(memberId, false);
                if (!r.ok) return void toast.error(r.message);
                toast.success(`${r.data.name} is switched off.`);
                router.refresh();
              });
            }}
          >
            <Power aria-hidden /> Switch off
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await setMemberActiveAction(memberId, true);
                if (!r.ok) return void toast.error(r.message);
                toast.success(`${r.data.name} is switched on.`);
                router.refresh();
              })
            }
          >
            <Power aria-hidden /> Switch on
          </Button>
        )}
      </div>
      {!canReset ? <p className="mt-3 text-sm text-muted-foreground">This person&apos;s sign-in is also used outside this organisation, so only they can change its password.</p> : null}
    </Panel>
  );
}
