"use client";

import { CheckCircle2, ExternalLink, Plus, Undo2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Chip, Labelled, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { askApprovalAction, decideApprovalAction, withdrawApprovalAction } from "@/lib/actions/flow";
import { askQuotationApprovalAction } from "@/lib/actions/quotes-acdri";
import { formatDate, money } from "@/lib/format";
import type { ApprovalCard, MyApprovals } from "@/lib/flow-data";
import { isSpecialSummary } from "@/lib/projects/plan";
import type { ToAskItem } from "@/lib/quotes-to-ask";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "waiting", label: "Waiting for me" },
  { key: "toask", label: "Waiting for me to ask" },
  { key: "asked", label: "Asked by me" },
  { key: "done", label: "Decided" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const ACTION_WORD: Record<string, string> = { RAISE: "Asked", APPROVE: "Approved", REJECT: "Rejected", CANCEL: "Withdrawn" };

export function ApprovalsView({ data }: { data: MyApprovals }) {
  const router = useRouter();
  const focus = data.cards.find((c) => c.id === data.focus) ?? null;
  const waiting = data.cards.filter((c) => c.mine);
  const asked = data.cards.filter((c) => c.requestedByMe && c.status === "WAITING");
  const done = data.cards.filter((c) => c.status !== "WAITING");
  const toAsk = data.toAsk.items;
  // "Waiting for me to ask" is its own section, shown only to the people the approval table lets ask for a quotation's rates.
  const showToAsk = data.toAsk.canAsk || toAsk.length > 0;
  const tabs = TABS.filter((t) => t.key !== "toask" || showToAsk);
  const counts: Record<Tab, number> = { waiting: waiting.length, toask: toAsk.length, asked: asked.length, done: done.length };
  const lists: Record<Exclude<Tab, "toask">, ApprovalCard[]> = { waiting, asked, done };
  const [tab, setTab] = useState<Tab>(focus ? (focus.mine ? "waiting" : focus.status === "WAITING" ? "asked" : "done") : waiting.length ? "waiting" : toAsk.length ? "toask" : "asked");
  const [askOpen, setAskOpen] = useState(false);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();

  const decide = (c: ApprovalCard, decision: "APPROVE" | "REJECT") =>
    start(async () => {
      const reason = await askReason({
        title: decision === "APPROVE" ? `Approve: ${c.summary}` : `Reject: ${c.summary}`,
        description: decision === "APPROVE" ? "Say why you approve. It is kept in the history." : "Say why you reject. The person who asked sees it.",
        confirmLabel: decision === "APPROVE" ? "Approve" : "Reject",
      });
      if (!reason) return;
      const r = await decideApprovalAction(c.id, decision, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success(decision === "REJECT" ? "Rejected." : r.data.status === "APPROVED" ? "Approved. It was the last approval." : "Approved. It now waits for the final approval.");
      router.refresh();
    });
  const askQuotation = (it: ToAskItem) =>
    start(async () => {
      const reason = await askReason({
        title: `Ask for approval: quotation ${it.quoteNo}${it.label ? ` ${it.label}` : ""}`,
        description: "Say why this rate or discount is right for this customer. The AGM and then the MD are asked.",
        confirmLabel: "Ask for approval",
      });
      if (!reason) return;
      const r = await askQuotationApprovalAction(it.quotationId, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Asked. It now waits for the AGM, then the MD.");
      router.refresh();
    });
  const withdraw = (c: ApprovalCard) =>
    start(async () => {
      const reason = await askReason({ title: `Withdraw: ${c.summary}`, description: "The request is cancelled. Say why.", confirmLabel: "Withdraw the request" });
      if (!reason) return;
      const r = await withdrawApprovalAction(c.id, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Request withdrawn.");
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      {reasonDialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="My approvals" className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn("inline-flex h-11 items-center gap-2 rounded-xl px-4 text-base font-medium", tab === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-primary")}
            >
              {t.label}
              <span className={cn("rounded-full px-2 text-sm", tab === t.key ? "bg-primary-foreground/20" : "bg-secondary")}>{counts[t.key]}</span>
            </button>
          ))}
        </div>
        {data.requestable.length ? (
          <Button type="button" onClick={() => setAskOpen(true)}>
            <Plus aria-hidden /> Ask for an approval
          </Button>
        ) : null}
      </div>

      {tab === "toask" ? (
        toAsk.length === 0 ? (
          <p className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">No quotation is waiting for your request.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              A rate or discount that differs from the authorised one is asked for by the head of the department. These quotations wait until you ask. Nothing is sent to the AGM until you do.
            </p>
            <ul className="flex flex-col gap-4">
            {toAsk.map((it) => (
              <li key={`${it.quotationId}:${it.label}`} className="rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-muted-foreground">{it.what}</p>
                    <h2 className="text-lg font-semibold">
                      Quotation {it.quoteNo}
                      {it.label ? ` ${it.label}` : ""}
                      {it.company ? ` · ${it.company}` : ""}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {it.madeBy ? `Made by ${it.madeBy} on ` : "Made on "}
                      {formatDate(it.madeAt)}
                      {it.deptCode ? ` · ${it.deptCode}` : ""} · {money(it.total)}
                    </p>
                  </div>
                  <Chip status="WAITING" label="Approval not asked yet" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button type="button" onClick={() => askQuotation(it)} disabled={pending}>
                    <Plus aria-hidden /> Ask for approval
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/quotations/${it.quotationId}`}>
                      <ExternalLink aria-hidden /> Open the quotation
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
            </ul>
          </div>
        )
      ) : lists[tab].length === 0 ? (
        <p className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">
          {tab === "waiting" ? "Nothing is waiting for you." : tab === "asked" ? "You have no request waiting." : "Nothing has been decided yet."}
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {lists[tab].map((c) => (
            <li key={c.id} className={cn("rounded-2xl border bg-card p-5 wrap-anywhere", data.focus === c.id && "ring-2 ring-primary")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">{c.ruleName}</p>
                  <h2 className="text-lg font-semibold">{c.summary}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Asked by {c.requestedByMe ? "you" : c.requestedBy} on {formatDate(c.requestedAt)}
                    {c.deptCode ? ` · ${c.deptCode}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isSpecialSummary(c.summary) ? <span className="rounded-full border border-amber-400 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-950">Special issue</span> : null}
                  <Chip status={c.status} label={c.status === "WAITING" ? c.stageLabel : undefined} />
                </div>
              </div>
              <p className="mt-3 whitespace-pre-line">
                <span className="text-muted-foreground">Reason: </span>
                {c.reason}
              </p>
              {c.status === "WAITING" ? <p className="mt-1 text-sm text-muted-foreground">Waiting for {c.waitingFor}</p> : null}
              {c.steps.length ? (
                <ol className="mt-3 divide-y rounded-lg border text-sm">
                  {c.steps.map((s) => (
                    <li key={s.id} className="flex flex-wrap gap-x-3 px-3 py-2">
                      <span className="font-medium">
                        {ACTION_WORD[s.action] ?? s.action}
                        {s.action === "APPROVE" ? (s.stage === "FIRST" ? " (first)" : s.stage === "FINAL" ? " (final)" : "") : ""}
                      </span>
                      <span>{s.who}</span>
                      <span className="text-muted-foreground">{formatDate(s.at)}</span>
                      <span className="basis-full text-muted-foreground">{s.reason}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {c.mine ? (
                  <>
                    <Button type="button" onClick={() => decide(c, "APPROVE")} disabled={pending}>
                      <CheckCircle2 aria-hidden /> Approve
                    </Button>
                    <Button type="button" variant="outline" onClick={() => decide(c, "REJECT")} disabled={pending}>
                      <XCircle aria-hidden /> Reject
                    </Button>
                  </>
                ) : null}
                {c.requestedByMe && c.status === "WAITING" ? (
                  <Button type="button" variant="outline" onClick={() => withdraw(c)} disabled={pending}>
                    <Undo2 aria-hidden /> Withdraw
                  </Button>
                ) : null}
                {c.link && c.link !== "/my-approvals" ? (
                  <Button asChild variant="ghost" size="sm">
                    <Link href={c.link}>
                      <ExternalLink aria-hidden /> Open
                    </Link>
                  </Button>
                ) : null}
                <HistoryButton kind="flow_request" id={c.id} name={c.summary} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <AskDialog open={askOpen} onOpenChange={setAskOpen} data={data} onDone={() => router.refresh()} />
    </div>
  );
}

function AskDialog({ open, onOpenChange, data, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; data: MyApprovals; onDone: () => void }) {
  const [ruleKey, setRuleKey] = useState("");
  const [deptCode, setDeptCode] = useState("");
  const [summary, setSummary] = useState("");
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const rule = data.requestable.find((r) => r.key === ruleKey);
  const send = () =>
    start(async () => {
      const r = await askApprovalAction({ ruleKey, deptCode: deptCode || null, summary, reason });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Sent for approval.");
      onOpenChange(false);
      setSummary("");
      setReason("");
      onDone();
    });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Ask for an approval</DialogTitle>
          <DialogDescription>Choose what you want approved. The approval table decides who is asked, first and then the final one.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Labelled label="What do you want approved?">
            <select className={selectCls} value={ruleKey} onChange={(e) => setRuleKey(e.target.value)} aria-label="What do you want approved">
              <option value="">Choose one</option>
              {data.requestable.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.no}. {r.action}
                </option>
              ))}
            </select>
          </Labelled>
          {rule?.note ? <p className="text-sm text-muted-foreground">{rule.note}</p> : null}
          <Labelled label="Department (if it is about one)">
            <select className={selectCls} value={deptCode} onChange={(e) => setDeptCode(e.target.value)} aria-label="Department">
              <option value="">None</option>
              {data.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="What exactly? (a few words)">
            <Input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={300} />
          </Labelled>
          <Labelled label="Why?">
            <textarea className={textareaCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={600} />
          </Labelled>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={send} disabled={pending || !ruleKey || summary.trim().length < 5 || reason.trim().length < 5}>
            Send for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
