"use client";

import { AlertTriangle, Loader2, Save, UserCog } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { saveHrAdminHeadAction } from "@/lib/actions/org";
import { personNeedsReason } from "@/lib/org/dept-people";
import { REASON_ASK } from "@/lib/reason";
import { ChipPicker } from "./chip-picker";

/**
 * Settings > Organisation: who the "HR & Admin head" is. It is a role given to one person here, not a name in the code; the approval-table
 * rows that say "HR & Admin head" go to them. While nobody holds it, the page warns, because those approvals have no one to decide them.
 */
export function HrAdminHeadCard({ people, head, steps }: { people: { id: string; name: string }[]; head: string | null; steps: string[] }) {
  const router = useRouter();
  const [value, setValue] = useState<string[]>(head ? [head] : []);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const opts = people.map((p) => ({ value: p.id, label: p.name }));
  const dirty = (value[0] ?? null) !== head;

  // No reason the first time; one when the person is changed or removed.
  const save = async (mustAsk: boolean) => {
    const reason = mustAsk ? await askReason({ title: "Change the HR & Admin head", description: "Say why the HR & Admin head is changing." }) : null;
    if (mustAsk && !reason) return;
    start(async () => {
      const r = await saveHrAdminHeadAction({ person: value[0] ?? null, reason });
      // Somebody holds it after all (set by another person meanwhile, or an account that is switched off): ask now.
      if (!r.ok && !reason && r.message === REASON_ASK) return void save(true);
      if (!r.ok) return void toast.error(r.message);
      toast.success("HR & Admin head saved.");
      router.refresh();
    });
  };

  return (
    <FormSection
      title="HR & Admin head"
      description={"One person. Approvals that say \"HR & Admin head\" in the approval table below go to them."}
      icon={<UserCog className="size-5" aria-hidden />}
    >
      {!head ? (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Nobody is the HR & Admin head yet, so these approvals have nobody to decide them: {steps.length ? steps.join("; ") : "none of the rows use this role at the moment"}. Choose the person below.
          </span>
        </p>
      ) : null}
      <div className="flex max-w-md flex-col gap-1.5">
        <span className="text-sm font-medium">HR & Admin head</span>
        <ChipPicker label="HR & Admin head" options={opts} value={value} onChange={setValue} max={1} addLabel="Choose the HR & Admin head…" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => save(personNeedsReason(head, value[0] ?? null))} disabled={pending || !dirty}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save HR & Admin head
        </Button>
        {dirty ? <span className="text-sm text-muted-foreground">Not saved yet.</span> : null}
        <HistoryButton kind="org_leaders" id="HR_ADMIN" name="HR & Admin head" />
      </div>
      {reasonDialog}
    </FormSection>
  );
}
