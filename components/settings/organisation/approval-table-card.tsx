"use client";

import { AlertTriangle, ClipboardCheck, Loader2, Pencil, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveApprovalRuleAction } from "@/lib/actions/org";
import { bothToken, fixedFinalTokens } from "@/lib/org/approval-table";
import type { OrgRule, Option } from "@/lib/org-data";
import { ChipPicker } from "./chip-picker";

/** How a cell's choice reads: "AGM", or "both Level 10: Admin and Level 11: Finance" for a choice that needs two people. */
const labeller = (options: Option[]) => (t: string): string => {
  const one = (x: string) => options.find((o) => o.value === x)?.label ?? x;
  return t.includes("+") ? `both ${t.split("+").map(one).join(" and ")}` : one(t);
};

/** "AGM or MD": a cell's choices, read as "any one of these". */
function Choices({ tokens, options }: { tokens: string[]; options: Option[] }) {
  const label = labeller(options);
  return <span>{tokens.map(label).join(" or ")}</span>;
}

/** Adds one choice that needs two different people to approve together (ACDRI's "Admin and Accounts"). */
function BothAdder({ options, onAdd }: { options: Option[]; onAdd: (token: string) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const ok = !!a && !!b && a !== b;
  const pick = (value: string, set: (v: string) => void, label: string) => (
    <select aria-label={label} className="h-10 w-full max-w-xs rounded-xl border border-input bg-card px-3 text-base" value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Choose…</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Needs two people together?</summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-muted-foreground">Both must approve, and they must be two different people. One of them alone is not enough.</p>
        {pick(a, setA, "First of the two")}
        {pick(b, setB, "Second of the two")}
        <Button type="button" variant="outline" size="sm" className="self-start" disabled={!ok} onClick={() => { onAdd(bothToken([a, b])); setA(""); setB(""); }}>
          Add as &ldquo;both&rdquo;
        </Button>
      </div>
    </details>
  );
}

function Editor({ rule, approverOptions, requesterOptions, onDone }: { rule: OrgRule; approverOptions: Option[]; requesterOptions: Option[]; onDone: () => void }) {
  const router = useRouter();
  const [requestedBy, setRequestedBy] = useState(rule.requestedBy);
  const [first, setFirst] = useState(rule.first);
  const [final, setFinal] = useState(rule.final);
  const [note, setNote] = useState(rule.note);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const ready = requestedBy.length > 0 && first.length > 0 && final.length > 0;
  const label = labeller(approverOptions);
  const addBoth = (set: (v: string[]) => void, list: string[]) => (t: string) => set(list.includes(t) ? list : [...list, t]);

  const save = async () => {
    const reason = await askReason({ title: `Change: ${rule.action}`, description: "Say why who asks for, or who approves, this action is changing." });
    if (!reason) return;
    start(async () => {
      const r = await saveApprovalRuleAction({ key: rule.key, requestedBy, first, final, note, reason });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Approval row saved.");
      onDone();
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-muted/40 p-4">
      <p className="text-sm text-muted-foreground">Where you choose more than one, any one of them can give that approval. For two people who must approve together (for example Admin and Accounts), use &ldquo;Needs two people together&rdquo;.</p>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Asked for by</span>
          <ChipPicker label="Asked for by" options={requesterOptions} value={requestedBy} onChange={setRequestedBy} addLabel="Add…" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">First approval</span>
          <ChipPicker label="First approval" options={approverOptions} value={first} onChange={setFirst} addLabel="Add…" labelOf={label} />
          <BothAdder options={approverOptions} onAdd={addBoth(setFirst, first)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Final approval</span>
          <ChipPicker label="Final approval" options={approverOptions} value={final} onChange={setFinal} addLabel="Add…" labelOf={label} locked={fixedFinalTokens(rule.key)} />
          {fixedFinalTokens(rule.key).length ? <p className="text-sm text-muted-foreground">The MD is fixed here. You can add people, but not remove the MD.</p> : null}
          <BothAdder options={approverOptions} onAdd={addBoth(setFinal, final)} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`note-${rule.key}`} className="text-sm font-medium">Note (optional)</label>
        <Textarea id={`note-${rule.key}`} className="min-h-16" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || !ready}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save this row
        </Button>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>Cancel</Button>
        {!ready ? <span className="text-sm text-amber-800 dark:text-amber-200">Choose at least one for each of the three.</span> : null}
      </div>
      {reasonDialog}
    </div>
  );
}

/** Settings > Organisation: the approval table. Each row is an action; who asks, who approves first and who approves last can be changed. */
export function ApprovalTableCard({ rules, approverOptions, requesterOptions }: { rules: OrgRule[]; approverOptions: Option[]; requesterOptions: Option[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <FormSection
      title="Who approves what"
      description={`ACDRI's approval table: ${rules.length} actions. A reason is always asked for. "Head of the department" means the head of the department the request is for.`}
      icon={<ClipboardCheck className="size-5" />}
    >
      <ol className="divide-y">
        {rules.map((r) => (
          <li key={r.key} className="flex flex-col gap-3 py-4" data-rule={r.key}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-medium"><span className="mr-2 text-muted-foreground">{r.no}.</span>{r.action}</h3>
              <div className="flex items-center gap-1">
                {editing === r.key ? null : (
                  <Button type="button" variant="outline" size="sm" onClick={() => setEditing(r.key)} aria-label={`Change who approves: ${r.action}`}>
                    <Pencil className="size-4" aria-hidden /> Change
                  </Button>
                )}
                <HistoryButton kind="approval_rule" id={r.key} name={r.action} />
              </div>
            </div>
            {editing === r.key ? (
              <Editor rule={r} approverOptions={approverOptions} requesterOptions={requesterOptions} onDone={() => setEditing(null)} />
            ) : (
              <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-3">
                <div><dt className="text-muted-foreground">Asked for by</dt><dd><Choices tokens={r.requestedBy} options={requesterOptions} /></dd></div>
                <div><dt className="text-muted-foreground">First approval</dt><dd><Choices tokens={r.first} options={approverOptions} /></dd></div>
                <div><dt className="text-muted-foreground">Final approval</dt><dd><Choices tokens={r.final} options={approverOptions} />{fixedFinalTokens(r.key).length ? <span className="text-muted-foreground"> (the MD is fixed)</span> : null}</dd></div>
              </dl>
            )}
            {r.note && editing !== r.key ? <p className="text-sm text-muted-foreground">{r.note}</p> : null}
            {r.warnings.length && editing !== r.key ? (
              <ul className="flex flex-col gap-0.5">
                {r.warnings.map((w) => (
                  <li key={w} className="flex items-start gap-1.5 text-sm text-amber-800 dark:text-amber-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {w}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </FormSection>
  );
}
