"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ensureAdminPlatformAccessAction, ensureAllRolesPaymentDeskAccessAction } from "@/lib/payadv/actions/platform";

/** Shown while some ERP roles can't open the Payment Desk (databases made before every role had access): one click gives every role the door. */
export function GiveEveryRoleAccess({ roles }: { roles: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-highlight/50 bg-highlight/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div>
        <p className="font-semibold">Some ERP roles can&apos;t open the Payment Desk yet</p>
        <p className="text-sm text-muted-foreground">
          {roles.join(", ")}. People with these roles won&apos;t see the Payment Desk even after you add them to an organisation. This only lets them in; what they can do inside is set by their organisation role.
        </p>
      </div>
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await ensureAllRolesPaymentDeskAccessAction();
            if (!r.ok) return void toast.error(r.message);
            toast.success(r.data.rolesChanged.length ? `Done. ${r.data.rolesChanged.join(", ")} can now use the Payment Desk.` : "Every ERP role already has access.");
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />} Give every ERP role access to the Payment Desk
      </Button>
    </div>
  );
}

/** Shown only while the ERP1 "Admin" role lacks the Payment Desk permissions: one click gives it both. */
export function GiveAdminAccess() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-highlight/50 bg-highlight/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div>
        <p className="font-semibold">The Admin role can&apos;t open the Payment Desk yet</p>
        <p className="text-sm text-muted-foreground">
          This ERP was set up before the Payment Desk existed. Give the Admin role access once, and everyone who has it can use the Payment Desk and set up organisations.
        </p>
      </div>
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await ensureAdminPlatformAccessAction();
            if (!r.ok) return void toast.error(r.message);
            toast.success(r.data.added.length ? "Done. The Admin role can now use the Payment Desk." : "The Admin role already has access.");
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />} Give the Admin role access to the Payment Desk
      </Button>
    </div>
  );
}
