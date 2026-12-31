"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import type { ActionResult } from "@/lib/actions/run-action";
import { STATUS_LABEL, type ShownStatus } from "@/lib/training/rules";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/training", label: "Programmes" },
  { href: "/training/list", label: "Programme list" },
  { href: "/training/people", label: "Faculty and committee" },
  { href: "/training/reports", label: "Report" },
];

/** On a phone the strip scrolls sideways inside its own box, and the page itself never does. */
export function TrainingNav() {
  const path = usePathname();
  const here = TABS.slice(1).find((t) => path.startsWith(t.href)) ?? TABS[0];
  return (
    <nav aria-label="Skill Development sections" className="mb-5 flex gap-1 overflow-x-auto border-b pb-3">
      {TABS.map((t) => {
        const on = t === here;
        return (
          <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={cn("inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-base font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

const TONE: Record<ShownStatus, "plain" | "soon" | "ok" | "closed" | "cancelled"> = { DRAFT: "plain", WAITING: "soon", OPEN: "ok", FINISHED: "closed", CANCELLED: "cancelled" };
export const ProgrammeTag = ({ status }: { status: ShownStatus }) => <Tag tone={TONE[status]}>{STATUS_LABEL[status]}</Tag>;

export const money = (v: number | string) => `${Number(v) < 0 ? "-" : ""}₹${Math.abs(Number(v)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Asks why, then does it. */
export function ReasonDialog({ title, description, label = "Reason", submitLabel, okMessage, act, onClose }: { title: string; description?: string; label?: string; submitLabel: string; okMessage: string; act: (reason: string) => Promise<ActionResult<unknown>>; onClose: () => void }) {
  const { pending, run } = useAct();
  const [reason, setReason] = useState("");
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={title} description={description} submitLabel={submitLabel} pending={pending} onSubmit={() => run(() => act(reason), okMessage, onClose)}>
      <Field label={label} required>
        {(p) => <textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} className="w-full rounded-xl border border-input bg-card px-3 py-2 text-base" />}
      </Field>
    </FormDialog>
  );
}
