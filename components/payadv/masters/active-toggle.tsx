"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import type { MasterResult } from "@/lib/payadv/masters/result";

/**
 * The Activate / Deactivate link on a list row. Deactivating something that open requests depend on
 * is answered with a warning (the original's 409): the person is asked "Deactivate anyway?" and, on
 * yes, the same change is sent again with `force`.
 */
export function ActiveToggle({
  isActive,
  what,
  change,
}: {
  isActive: boolean;
  /** For the confirmation, e.g. "staff member". */
  what: string;
  change: (isActive: boolean, force: boolean) => Promise<MasterResult<unknown>>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();

  const toggle = () =>
    start(async () => {
      let r = await change(!isActive, false);
      if (!r.ok && r.inProgressCount !== undefined) {
        const yes = await confirm({ title: `Deactivate this ${what}?`, description: r.message, confirmLabel: "Deactivate anyway", destructive: true });
        if (!yes) return;
        r = await change(!isActive, true);
      }
      if (!r.ok) return void toast.error(r.message);
      toast.success(isActive ? "Deactivated." : "Activated.");
      router.refresh();
    });

  return (
    <>
      {dialog}
      <button type="button" onClick={toggle} disabled={pending} className="font-medium text-muted-foreground hover:underline disabled:opacity-50">
        {isActive ? "Deactivate" : "Activate"}
      </button>
    </>
  );
}

export function StatusPill({ isActive }: { isActive: boolean }) {
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${isActive ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700"}`}>
      {isActive ? "Active" : "Inactive"}
    </span>
  );
}
