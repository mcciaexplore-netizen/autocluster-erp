"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { addNoteAction, cancelInterviewAction, generateLetterAction, rescreenAction, sendOfferAction, setStageAction, withdrawOfferAction } from "@/lib/recruitment/actions/admin";
import { REC_STAGES, STAGE_LABEL, type RecStage } from "@/lib/recruitment/rec.manifest";
import { FeedbackDialog, OfferDialog, ScheduleInterviewDialog } from "./Dialogs";
import { AddToHrStudioButton } from "./HrStudioButton";
import { useAct } from "./use-act";

type Cand = { id: string; name: string; jobTitle: string; status: RecStage; rounds: number; roundNames: string[]; done: number };

/** The buttons at the top right of a candidate's page; which ones show depends on where they are in the pipeline. */
export function CandidateActions({ c, templates, googleMeet = false, addToHrStudio = false }: { c: Cand; templates: string[]; googleMeet?: boolean; addToHrStudio?: boolean }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<null | "interview" | "offer">(null);
  const move = (stage: RecStage, word: string) => act(() => setStageAction([c.id], stage), { done: `${c.name}: ${word}.` });
  const reject = async () => {
    if (await confirm({ title: `Reject ${c.name}?`, message: "They are emailed the \"Rejected\" message.", confirmLabel: "Reject", danger: true })) move("rejected", "rejected");
  };
  const closed = c.status === "hired" || c.status === "rejected";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {c.status === "hired" && addToHrStudio && <AddToHrStudioButton candidate={{ id: c.id, name: c.name }} />}
      {(c.status === "new" || c.status === "screening") && <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => move("shortlisted", "shortlisted")}>Shortlist</button>}
      {!closed && c.status !== "offer" && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setDialog("interview")}>Schedule interview</button>}
      {!closed && (c.status === "interview" || c.status === "shortlisted" || c.status === "offer") && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setDialog("offer")}>Make offer</button>}
      {!closed && <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={reject}>Reject</button>}
      <label className="flex items-center gap-1.5 text-xs text-muted">Move to
        <select className="input !h-9 w-auto !py-1 text-sm" value={c.status} disabled={pending} onChange={(e) => move(e.target.value as RecStage, STAGE_LABEL[e.target.value as RecStage].toLowerCase())}>
          {REC_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select></label>
      {dialog === "interview" && <ScheduleInterviewDialog candidate={{ id: c.id, name: c.name, jobTitle: c.jobTitle, rounds: c.rounds, roundNames: c.roundNames, done: c.done }} templates={templates} googleMeet={googleMeet} onClose={() => setDialog(null)} />}
      {dialog === "offer" && <OfferDialog candidate={{ id: c.id, name: c.name, jobTitle: c.jobTitle }} onClose={() => setDialog(null)} />}
    </div>
  );
}

export function RescreenButton({ id }: { id: string }) {
  const { pending, act } = useAct();
  return <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => rescreenAction(id))}><RefreshCw size={14} className={pending ? "animate-spin" : undefined} /> {pending ? "Screening…" : "Re-screen"}</button>;
}

export function NoteForm({ id }: { id: string }) {
  const { pending, act } = useAct();
  const [text, setText] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act(() => addNoteAction(id, text), { after: () => setText("") }); }}>
      <input className="input" aria-label="Add a note" placeholder="Add a note to the timeline" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>Add</button>
    </form>
  );
}

/** One interview's buttons on the candidate's Interviews tab and on Interviews: feedback (then maybe an offer), cancel. */
export function InterviewButtons({ iv, candidate }: { iv: { id: string; roundName: string; candidateName: string; status: string; hasFeedback: boolean }; candidate: { id: string; name: string; jobTitle: string } }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<null | "feedback" | "offer">(null);
  return (
    <div className="flex justify-end gap-1.5 whitespace-nowrap">
      {iv.status !== "cancelled" && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setDialog("feedback")}>{iv.hasFeedback ? "Edit feedback" : "Add feedback"}</button>}
      {iv.status === "scheduled" && <button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending}
        onClick={async () => { if (await confirm({ title: `Cancel ${iv.roundName}?`, message: "The interviewer and candidate are not told automatically: let them know.", confirmLabel: "Cancel interview", danger: true })) act(() => cancelInterviewAction(iv.id)); }}>Cancel</button>}
      {dialog === "feedback" && <FeedbackDialog interview={iv} onClose={() => setDialog(null)} onOffer={() => setDialog("offer")} />}
      {dialog === "offer" && <OfferDialog candidate={candidate} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** One offer's buttons: generate the letter, view it, send it to the candidate, withdraw. */
export function OfferButtons({ o }: { o: { id: string; status: string; hasLetter: boolean; candidateName: string } }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  return (
    <div className="flex justify-end gap-1.5 whitespace-nowrap">
      {(o.status === "draft" || o.status === "sent") && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => generateLetterAction(o.id))}>{o.hasLetter ? "Regenerate letter" : "Generate offer letter"}</button>}
      <a className="btn btn-ghost btn-sm" href={`/api/recruitment/offers/${o.id}/letter`} target="_blank" rel="noopener noreferrer">View PDF</a>
      {(o.status === "draft" || o.status === "sent") && <button type="button" className="btn btn-primary btn-sm" disabled={pending}
        onClick={async () => { if (await confirm({ title: o.status === "sent" ? "Send the offer again?" : `Send the offer to ${o.candidateName}?`, message: "They get an email with the letter and buttons to accept or decline.", confirmLabel: "Send" })) act(() => sendOfferAction(o.id)); }}>{o.status === "sent" ? "Resend" : "Send"}</button>}
      {o.status !== "accepted" && <button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending}
        onClick={async () => { if (await confirm({ title: "Withdraw this offer?", message: "It is deleted. A candidate who has the link can no longer answer it.", confirmLabel: "Withdraw", danger: true })) act(() => withdrawOfferAction(o.id)); }}>Withdraw</button>}
    </div>
  );
}
