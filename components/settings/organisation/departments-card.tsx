"use client";

import { Building2, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { saveDeptPeopleAction } from "@/lib/actions/org";
import type { OrgDepartment } from "@/lib/org-data";
import { deptPeopleNeedReason } from "@/lib/org/dept-people";
import { REASON_ASK } from "@/lib/reason";
import { ChipPicker } from "./chip-picker";

type People = { id: string; name: string }[];

function Row({ d, people }: { d: OrgDepartment; people: People }) {
  const router = useRouter();
  const [head, setHead] = useState<string[]>(d.head ? [d.head] : []);
  const [assistants, setAssistants] = useState<string[]>(d.assistants);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const opts = people.map((p) => ({ value: p.id, label: p.name }));
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const dirty = !same(head, d.head ? [d.head] : []) || !same(assistants, d.assistants);

  // No reason to fill an empty place for the first time; one when somebody already there is changed or removed.
  const save = async (mustAsk: boolean) => {
    const reason = mustAsk ? await askReason({ title: `Change the people of ${d.name}`, description: "Say why the head or the Assistant Managers are changing." }) : null;
    if (mustAsk && !reason) return;
    start(async () => {
      const r = await saveDeptPeopleAction({ deptCode: d.code, head: head[0] ?? null, assistants, reason });
      // Somebody is there after all (set by another person meanwhile, or an account that is switched off): ask now.
      if (!r.ok && !reason && r.message === REASON_ASK) return void save(true);
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${d.name} saved.`);
      router.refresh();
    });
  };

  return (
    <li className="flex flex-col gap-3 py-4" data-dept={d.code}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-medium">{d.name} <span className="text-sm font-normal text-muted-foreground">({d.code}){d.isLab ? " · lab" : ""}</span></h3>
        </div>
        <HistoryButton kind="department" id={d.code} name={d.name} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Head of department</span>
          <ChipPicker label={`Head of ${d.name}`} options={opts.filter((o) => !assistants.includes(o.value))} value={head} onChange={setHead} max={1} addLabel="Choose the head…" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Assistant Managers</span>
          <ChipPicker label={`Assistant Managers of ${d.name}`} options={opts.filter((o) => !head.includes(o.value))} value={assistants} onChange={setAssistants} addLabel="Add an Assistant Manager…" emptyText="None" />
        </div>
      </div>
      {dirty ? (
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" onClick={() => save(deptPeopleNeedReason({ head: d.head, assistants: d.assistants }, { head: head[0] ?? null, assistants }))} disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save {d.name}
          </Button>
          <span className="text-sm text-muted-foreground">Not saved yet.</span>
        </div>
      ) : null}
      {reasonDialog}
    </li>
  );
}

/** Settings > Organisation: each department's head and Assistant Managers. */
export function DepartmentsCard({ departments, people }: { departments: OrgDepartment[]; people: People }) {
  return (
    <FormSection title="Departments and their heads" description="Choose who heads each department and who its Assistant Managers are. One head can head several departments (for example one head for RPT, PPF and Design). Add or switch off departments in Settings > Lists." icon={<Building2 className="size-5" />}>
      {people.length === 0 ? <p className="mb-3 text-sm text-amber-800 dark:text-amber-200">No one who can sign in has been added yet. Add people in Settings &gt; Users first.</p> : null}
      <ul className="divide-y">
        {departments.map((d) => (
          <Row key={d.code} d={d} people={people} />
        ))}
      </ul>
    </FormSection>
  );
}
