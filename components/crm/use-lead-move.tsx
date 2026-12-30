"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useCan } from "@/components/auth/permissions-provider";
import { useConfirm } from "@/components/common/confirm";
import { moveLeadAction, type StageAnswers } from "@/lib/actions/crm";
import { LostDialog } from "./lost-dialog";
import { StageAsksDialog, type AsksRequest } from "./stage-asks-dialog";

type MovableLead = { id: string; title: string; stageId: string };
type StageLite = { id: string; name: string; type: "OPEN" | "WON" | "LOST"; asks?: string[] };

/**
 * One place for the stage-move rules, used by the board, the stage bar and the buttons:
 * - Lost opens the reason form; the enquiry only moves once a reason is saved.
 * - Won moves it, then asks "Make [Company] a customer now?" (when it isn't one yet).
 * - Won/Lost back to an open stage reopens it.
 */
export function useLeadMove({ stages, lostReasons, onMoved }: { stages: StageLite[]; lostReasons: { id: string; name: string }[]; onMoved?: () => void }) {
  const router = useRouter();
  const can = useCan();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [lost, setLost] = useState<{ lead: MovableLead; stageId: string; hooks?: Hooks } | null>(null);
  // A stage that asks questions (GST details, what is pending, how the customer confirmed): asked here, then the move is retried.
  const [asking, setAsking] = useState<{ lead: MovableLead; stageId: string; request: AsksRequest; hooks?: Hooks } | null>(null);

  type Hooks = { optimistic?: () => void; revert?: () => void };

  const askConvert = async (leadId: string, company: string) => {
    const yes = await confirm({
      title: `Make ${company} a customer now?`,
      description: "You'll get the customer form with the enquiry's details filled in. Add the address, GST and PAN, then save.",
      confirmLabel: "Yes, convert",
      cancelLabel: "Later",
    });
    if (yes) router.push(`/customers/new?lead=${leadId}`);
  };

  const doMove = (l: MovableLead, stageId: string, lostInfo?: { reasonId: string; note: string }, hooks?: Hooks, answers?: StageAnswers) =>
    start(async () => {
      hooks?.optimistic?.();
      const r = await moveLeadAction(l.id, stageId, lostInfo, answers);
      if (!r.ok) {
        hooks?.revert?.();
        if (r.needs?.length) {
          const to = stages.find((s) => s.id === stageId);
          return void setAsking({ lead: l, stageId, hooks, request: { stageName: to?.name ?? "this stage", needs: r.needs, prefill: r.prefill } });
        }
        return void toast.error(r.message);
      }
      setLost(null);
      setAsking(null);
      router.refresh();
      onMoved?.();
      const d = r.data;
      if (!d.changed) return;
      if (d.toType === "WON") {
        toast.success(`“${l.title}” is won`);
        if (!d.customerId) void askConvert(d.leadId, d.companyName);
      } else if (d.toType === "LOST") toast.success(`“${l.title}” marked as lost`);
      else if (d.fromType !== "OPEN") toast.success(`“${l.title}” reopened in ${d.toName}`);
      else toast.success(`Moved to ${d.toName}`);
      if (d.poQuery) toast.warning(`${d.poQuery} The quotation team and the head of department have been told.`, { duration: 15000 });
      // Quotations (Module 4): a Test Request Form made by this move, and the offer of a quotation at the quotation steps.
      if (d.trfBuilt && d.trfMessage) toast.success(d.trfMessage, { action: { label: "Open enquiry", onClick: () => router.push(`/crm/enquiries/${d.leadId}`) }, duration: 10000 });
      else if (d.trfMessage) toast(d.trfMessage, { duration: 10000 });
      if (d.quotation) {
        const q = d.quotation;
        if (can("quotes.view")) toast(`This enquiry has quotation ${q.quoteNo}.`, { action: { label: "Open quotation", onClick: () => router.push(`/quotations/${q.id}`) }, duration: 10000 });
      } else if (d.quoteBlock && can("quotes.edit")) {
        const b = d.quoteBlock;
        toast(b.message, { action: { label: b.linkLabel, onClick: () => router.push(b.link) }, duration: 12000 });
      } else if (d.quoteStage && can("quotes.edit")) toast("Ready to quote this enquiry?", { action: { label: "Create quotation", onClick: () => router.push(`/quotations/new?lead=${d.leadId}`) }, duration: 10000 });
      // "NDA, if required": the stage that asks for the NDA offers it after the move, never blocking.
      if (d.toType === "OPEN" && stages.find((s) => s.id === stageId)?.asks?.includes("nda"))
        toast("NDA, if required: share ACDRI's NDA or attach the customer's own on the enquiry page.", { action: { label: "Open enquiry", onClick: () => router.push(`/crm/enquiries/${d.leadId}`) }, duration: 10000 });
    });

  const moveTo = (l: MovableLead, stageId: string, hooks?: Hooks) => {
    if (stageId === l.stageId) return;
    const to = stages.find((s) => s.id === stageId);
    if (!to) return void toast.error("That stage no longer exists. Please refresh the page.");
    if (to.type === "LOST") return setLost({ lead: l, stageId, hooks });
    doMove(l, stageId, undefined, hooks);
  };

  const markWon = (l: MovableLead) => {
    const won = stages.find((s) => s.type === "WON");
    if (won) moveTo(l, won.id);
  };
  const markLost = (l: MovableLead) => {
    const st = stages.find((s) => s.type === "LOST");
    if (st) moveTo(l, st.id);
  };

  const elements = (
    <>
      {dialog}
      <LostDialog
        open={!!lost}
        title={`Mark “${lost?.lead.title ?? ""}” as lost?`}
        reasons={lostReasons}
        pending={pending}
        onCancel={() => setLost(null)}
        onConfirm={(v) => lost && doMove(lost.lead, lost.stageId, v, lost.hooks)}
      />
      <StageAsksDialog request={asking?.request ?? null} pending={pending} onCancel={() => setAsking(null)} onConfirm={(a) => asking && doMove(asking.lead, asking.stageId, undefined, asking.hooks, a)} />
    </>
  );

  return { moveTo, markWon, markLost, pending, elements, confirm };
}
