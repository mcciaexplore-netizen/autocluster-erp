"use client";

import { Loader2, Save, Scale } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveEmergencyLimitAction } from "@/lib/actions/org";

/** Settings > Organisation: limits that rules depend on. For now, the emergency goods receipt limit. */
export function LimitsCard({ emergencyLimit }: { emergencyLimit: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(emergencyLimit));
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const n = value.trim() === "" ? NaN : Number(value);
  const dirty = n !== emergencyLimit;

  const save = async () => {
    if (!Number.isInteger(n) || n < 0) return void toast.error("Please enter a whole number of rupees.");
    const reason = await askReason({ title: "Change the emergency goods receipt limit", description: "Say why the limit is changing." });
    if (!reason) return;
    start(async () => {
      const r = await saveEmergencyLimitAction({ rupees: n, reason });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Limit saved.");
      router.refresh();
    });
  };

  return (
    <FormSection title="Limits" description="Amounts that a rule depends on." icon={<Scale className="size-5" />}>
      <Field label="Emergency goods receipt limit (Rs)" helper="Stock may be taken in without a purchase order, against an approval, up to this amount. ACDRI's answer is Rs 5,000.">
        {(p) => <Input {...p} inputMode="numeric" className="max-w-48" value={value} onChange={(e) => setValue(e.target.value)} />}
      </Field>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || !dirty}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save limit
        </Button>
        {dirty ? <span className="text-sm text-muted-foreground">Not saved yet.</span> : null}
        <HistoryButton kind="org_setting" id="emergency_receipt_limit" name="emergency goods receipt limit" />
      </div>
      {reasonDialog}
    </FormSection>
  );
}
