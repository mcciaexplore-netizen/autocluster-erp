"use client";

import { Crown, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { saveLeadersAction } from "@/lib/actions/org";
import { leadersNeedReason } from "@/lib/org/dept-people";
import { REASON_ASK } from "@/lib/reason";
import { ChipPicker } from "./chip-picker";

/** Settings > Organisation: who the AGM and the MD are. Any one of the people listed for a position may give its approval. */
export function LeadersCard({ people, leaders }: { people: { id: string; name: string }[]; leaders: { AGM: string[]; MD: string[] } }) {
  const router = useRouter();
  const [agm, setAgm] = useState(leaders.AGM);
  const [md, setMd] = useState(leaders.MD);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const opts = people.map((p) => ({ value: p.id, label: p.name }));
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const dirty = !same(agm, leaders.AGM) || !same(md, leaders.MD);

  // No reason to fill an empty place for the first time; one when somebody already there is changed or removed.
  const save = async (mustAsk: boolean) => {
    const reason = mustAsk ? await askReason({ title: "Change the AGM or the MD", description: "Say why the AGM or the MD is changing." }) : null;
    if (mustAsk && !reason) return;
    start(async () => {
      const r = await saveLeadersAction({ agm, md, reason });
      // Somebody is there after all (set by another person meanwhile, or an account that is switched off): ask now.
      if (!r.ok && !reason && r.message === REASON_ASK) return void save(true);
      if (!r.ok) return void toast.error(r.message);
      toast.success("AGM and MD saved.");
      router.refresh();
    });
  };

  return (
    <FormSection title="AGM and MD" description="They sit above every department. If you choose more than one person for a position, any one of them can give that approval." icon={<Crown className="size-5" />}>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">AGM</span>
          <ChipPicker label="AGM" options={opts} value={agm} onChange={setAgm} max={3} addLabel="Add the AGM…" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">MD</span>
          <ChipPicker label="MD" options={opts} value={md} onChange={setMd} max={3} addLabel="Add the MD…" />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => save(leadersNeedReason(leaders, { AGM: agm, MD: md }))} disabled={pending || !dirty}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save AGM and MD
        </Button>
        {dirty ? <span className="text-sm text-muted-foreground">Not saved yet.</span> : null}
        <HistoryButton kind="org_leaders" id="AGM+MD" name="AGM and MD" />
      </div>
      {reasonDialog}
    </FormSection>
  );
}
