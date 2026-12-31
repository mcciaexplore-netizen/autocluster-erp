"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { Fact, Notice, Section } from "@/components/maintenance/ui";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { askLateEntryAction, decideLateEntryAction, removeMoneyLineAction, saveFacultyFeedbackAction, saveMoneyLineAction } from "@/lib/actions/training";
import { formatDate } from "@/lib/format";
import type { ProgrammeView } from "@/lib/training-data";
import { BillAllDialog, EvaluationDialog, FeedbackDialog, ReceiptDialog } from "./person-dialogs";
import { money, ReasonDialog } from "./ui";

const paise = (p: number) => money(p / 100);
type Line = ProgrammeView["money"]["lines"][number];

/** The fees billed and received, and the budget against what was really spent and received. */
export function MoneySection({ data }: { data: ProgrammeView }) {
  const { p, manage, money: m } = data;
  const { pending, run } = useAct();
  const [open, setOpen] = useState<"bill" | "receipt" | { line: Line | null; side: Line["side"] } | null>(null);
  const live = p.status === "OPEN" || p.status === "FINISHED";
  const lump = p.payMethod === "LUMP" && Number(p.fee) > 0;
  const paper = "inline-flex min-h-11 items-center text-primary underline";
  const t = m.totals;
  const list = (side: Line["side"], title: string) => (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        {manage ? <Button type="button" size="sm" variant="outline" onClick={() => setOpen({ line: null, side })}>{side === "INCOME" ? "Add income" : "Add an expense"}</Button> : null}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">
        {side === "INCOME" ? <li className="p-3"><p className="font-medium">Fees</p><p className="text-sm text-muted-foreground">Received {paise(m.fees.receivedPaise)}, from the invoices and receipts</p></li> : null}
        {m.lines.filter((l) => l.side === side).map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="font-medium wrap-anywhere">{l.label}</p>
              <p className="text-sm text-muted-foreground wrap-anywhere">Budget {l.planned ? money(l.planned) : "none"} · Actual {l.actual ? money(l.actual) : "not yet"}{l.note ? ` · ${l.note}` : ""}</p>
            </div>
            {manage ? (
              <span className="flex gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen({ line: l, side })}>Change</Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => removeMoneyLineAction(l.id), "Line removed")}>Remove</Button>
              </span>
            ) : null}
          </li>
        ))}
        {side === "EXPENSE" && !m.lines.some((l) => l.side === side) ? <li className="p-3 text-muted-foreground">No expenses written yet.</li> : null}
      </ul>
    </div>
  );
  return (
    <Section
      title="Money"
      actions={
        manage && live && lump ? (
          p.receiptOnly ? (data.receipt ? null : <Button type="button" variant="outline" onClick={() => setOpen("receipt")}>Record the payment</Button>) : data.billable && !data.invoice ? <Button type="button" variant="outline" onClick={() => setOpen("bill")}>Start an invoice</Button> : null
        ) : null
      }
    >
      <dl className="grid gap-4 sm:grid-cols-3">
        <Fact label="Fees billed">{paise(m.fees.billedPaise)}</Fact>
        <Fact label="Fees received">{paise(m.fees.receivedPaise)}</Fact>
        <Fact label="Fees still owed">{paise(m.fees.owedPaise)}</Fact>
      </dl>
      {data.invoice ? <p className="mt-2 flex flex-wrap items-center gap-2 text-base">Whole programme: {data.invoice.href ? <a className={paper} href={data.invoice.href}>{data.invoice.label}</a> : data.invoice.label} <Tag tone={data.invoice.state === "Paid" ? "ok" : "soon"}>{data.invoice.state}</Tag></p> : null}
      {data.receipt ? <p className="mt-2 text-base wrap-anywhere">{money(data.receipt.amount)} received from {data.receipt.from}: <a className={paper} href={`/training/receipts/${p.id}/pdf`} target="_blank" rel="noreferrer">Receipt</a></p> : null}
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        {list("INCOME", "Income")}
        {list("EXPENSE", "Expenses")}
      </div>
      <dl className="mt-5 grid gap-4 border-t pt-4 sm:grid-cols-3">
        <Fact label="Income">{`${paise(t.actualIn)} (budget besides fees ${paise(t.plannedIn)})`}</Fact>
        <Fact label="Expenses">{`${paise(t.actualOut)} (budget ${paise(t.plannedOut)})`}</Fact>
        <Fact label="Income less expenses">{paise(t.actualIn - t.actualOut)}</Fact>
      </dl>
      {open === "bill" ? <BillAllDialog programmeId={p.id} fee={p.fee} companies={data.companies} onClose={() => setOpen(null)} /> : null}
      {open === "receipt" ? <ReceiptDialog r={null} programmeId={p.id} fee={p.fee} today={data.today} onClose={() => setOpen(null)} /> : null}
      {open && typeof open === "object" ? <LineDialog programmeId={p.id} line={open.line} side={open.side} onClose={() => setOpen(null)} /> : null}
    </Section>
  );
}

function LineDialog({ programmeId, line, side, onClose }: { programmeId: string; line: Line | null; side: Line["side"]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ label: line?.label ?? "", planned: line?.planned ? String(Number(line.planned)) : "", actual: line?.actual ? String(Number(line.actual)) : "", note: line?.note ?? "" });
  const box = (k: keyof typeof v, label: string, max: number, required = false, number = false) => (
    <Field label={label} required={required} optional={!required}>{(p) => <input {...p} inputMode={number ? "decimal" : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} maxLength={max} className={fieldCls} autoComplete="off" />}</Field>
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`${line ? "Change" : "Add"} ${side === "INCOME" ? "income" : "an expense"}`} description={side === "INCOME" ? "Fees are counted by themselves. Write only other income here, for example a sponsor." : undefined} pending={pending} onSubmit={() => run(() => saveMoneyLineAction(programmeId, line?.id ?? null, { ...v, side }), "Saved", onClose)}>
      {box("label", "What it is for", 160, true)}
      <div className="grid gap-4 sm:grid-cols-2">
        {box("planned", "Budget (₹)", 20, false, true)}
        {box("actual", "Actual (₹)", 20, false, true)}
      </div>
      {box("note", "Note", 500)}
    </FormDialog>
  );
}

/** What each trainer said, and how Skill Development evaluates them. */
export function TrainersSection({ data }: { data: ProgrammeView }) {
  const [open, setOpen] = useState<{ kind: "says" | "mark"; id: string } | null>(null);
  const started = (data.p.status === "OPEN" || data.p.status === "FINISHED") && data.p.startsOn <= data.today;
  if (!started || !data.trainers.length) return null;
  const chosen = data.trainers.find((t) => t.id === open?.id);
  return (
    <Section title="Trainers">
      <ul className="flex flex-col divide-y rounded-xl border">
        {data.trainers.map((t) => (
          <li key={t.id} className="flex flex-col gap-2 p-3">
            <p className="font-semibold wrap-anywhere">{t.name}</p>
            <p className="text-sm text-muted-foreground wrap-anywhere">{t.feedback ? `Their feedback: ${t.feedback.answers.map((a) => `${a.question} ${a.score}`).join(", ")}${t.feedback.comment ? `. ${t.feedback.comment}` : ""}` : "No feedback from them yet."}</p>
            <p className="text-sm text-muted-foreground wrap-anywhere">{t.evaluation ? `Evaluated ${t.evaluation.score} of 5${t.evaluation.remarks ? `. ${t.evaluation.remarks}` : ""}` : "Not evaluated yet."}</p>
            {data.manage ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setOpen({ kind: "says", id: t.id })}>{t.feedback ? "Change their feedback" : "Record their feedback"}</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setOpen({ kind: "mark", id: t.id })}>{t.evaluation ? "Change the evaluation" : "Evaluate"}</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {open?.kind === "says" && chosen ? <FeedbackDialog name={chosen.name} given={chosen.feedback} questions={data.trainerQuestions} save={(s, c) => saveFacultyFeedbackAction(data.p.id, chosen.id, s, c)} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "mark" && chosen ? <EvaluationDialog programmeId={data.p.id} trainer={chosen} onClose={() => setOpen(null)} /> : null}
    </Section>
  );
}

/** Said at the top while the programme is closed for entries, or opened again for a few days. */
export function LateNotice({ data }: { data: ProgrammeView }) {
  const { late, manage, p } = data;
  const [open, setOpen] = useState<"ask" | "yes" | "no" | null>(null);
  if (late.openUntil) return <Notice>Open for late entries until {formatDate(late.openUntil)}.</Notice>;
  if (!late.locked) return null;
  const w = late.waiting;
  return (
    <Notice tone="warn">
      <p>Closed for entries since {formatDate(late.closesOn)}. {w ? `Next: the AGM or the MD answers. Reason given: ${w.reason}` : late.refused ? `Late entries were refused: ${late.refused}` : ""}</p>
      {w?.mayAnswer ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => setOpen("yes")}>Allow late entries</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen("no")}>Refuse</Button>
        </div>
      ) : !w && manage ? (
        <div className="mt-2"><Button type="button" size="sm" variant="outline" onClick={() => setOpen("ask")}>Ask the AGM or the MD</Button></div>
      ) : null}
      {open === "ask" ? <ReasonDialog title="Ask for late entries" submitLabel="Ask" okMessage="The AGM and the MD have been asked" act={(r) => askLateEntryAction(p.id, r)} onClose={() => setOpen(null)} /> : null}
      {w && (open === "yes" || open === "no") ? <ReasonDialog title={open === "yes" ? "Allow late entries" : "Refuse late entries"} submitLabel={open === "yes" ? "Allow" : "Refuse"} okMessage="Answer saved" act={(r) => decideLateEntryAction(w.id, open === "yes", r)} onClose={() => setOpen(null)} /> : null}
    </Notice>
  );
}
