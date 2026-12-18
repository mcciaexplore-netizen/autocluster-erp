"use client";

import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { Modal } from "@/components/recruitment/host/Modal";
import { candidateOptionsAction, createOfferAction, feedbackAction, scheduleInterviewAction, searchPeopleAction } from "@/lib/recruitment/actions/admin";
import { useAct } from "./use-act";

/** Recruitment's dialogs, shared by the candidate profile, Interviews and Offers. */

type Person = { id: string; name: string; email: string };

/** Search the ERP's people (one character is enough). */
export function PersonPicker({ label, value, onPick }: { label: string; value: Person | null; onPick: (p: Person | null) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Person[]>([]);
  useEffect(() => {
    if (!q.trim()) return;
    let live = true;
    const t = setTimeout(() => void searchPeopleAction(q).then((r) => { if (live) setFound(r); }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line px-3 py-2 text-sm">
        <span><b className="text-ink">{value.name}</b> <span className="text-subtle">{value.email}</span></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(null)}>Change</button>
      </div>
    );
  }
  return (
    <div className="relative">
      <input className="input" aria-label={label} placeholder="Type a name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      {q.trim() && found.length > 0 && (
        <ul role="listbox" className="absolute inset-x-0 z-20 mt-1 max-h-60 overflow-auto rounded-[10px] border border-line bg-white shadow-card">
          {found.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-alt" onClick={() => { onPick(p); setQ(""); setFound([]); }}>
                <b className="text-ink">{p.name}</b> <span className="text-subtle">{p.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type CandOpt = { id: string; name: string; jobTitle: string; rounds: number; roundNames: string[]; done: number };

/** Pick a candidate (when the dialog is opened from Interviews or Offers rather than from a candidate). */
function CandidatePicker({ value, onPick }: { value: CandOpt | null; onPick: (c: CandOpt | null) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<CandOpt[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void candidateOptionsAction(q).then((r) => { if (live) setFound(r); }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line px-3 py-2 text-sm">
        <span><b className="text-ink">{value.name}</b> <span className="text-subtle">{value.jobTitle}</span></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(null)}>Change</button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <input className="input" aria-label="Candidate" placeholder="Search candidates by name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-48 overflow-auto rounded-[10px] border border-line">
        {found.map((c) => (
          <li key={c.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-alt" onClick={() => onPick(c)}><b className="text-ink">{c.name}</b> <span className="text-subtle">{c.jobTitle}</span></button></li>
        ))}
        {found.length === 0 && <li className="px-3 py-2 text-sm text-subtle">No candidates in progress match.</li>}
      </ul>
    </div>
  );
}

const DURATIONS = [30, 45, 60, 90];
const label = (t: string) => <span className="label-xs mb-1.5 block">{t}</span>;
const tomorrow = () => new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);

type MeetingType = "google_meet" | "other" | "in_person";

/**
 * Schedule a round. Meeting type: Google Meet (its link is made by Google Calendar; offered only when Google Calendar is connected, and
 * then the default), another link HR pastes (Zoom, Teams, Meet), or in person (a location).
 */
export function ScheduleInterviewDialog({ candidate, templates, onClose, googleMeet = false }: { candidate?: CandOpt; templates: string[]; onClose: () => void; googleMeet?: boolean }) {
  const { pending, act } = useAct();
  const [cand, setCand] = useState<CandOpt | null>(candidate ?? null);
  const next = cand ? Math.min(cand.done + 1, Math.max(cand.rounds, cand.done + 1)) : 1;
  const [round, setRound] = useState<number | null>(null);
  const roundNumber = round ?? next;
  const [roundName, setRoundName] = useState("");
  const [date, setDate] = useState(tomorrow());
  const [time, setTime] = useState("11:00");
  const [duration, setDuration] = useState(60);
  const [interviewer, setInterviewer] = useState<Person | null>(null);
  const [where, setWhere] = useState<MeetingType>(googleMeet ? "google_meet" : "other");
  const [place, setPlace] = useState("");
  const [link, setLink] = useState("");
  const [notes, setNotes] = useState("");
  const suggested = cand?.roundNames[roundNumber - 1] ?? templates[roundNumber - 1] ?? `Round ${roundNumber}`;
  const submit = () => act(() => scheduleInterviewAction({
    candidateId: cand?.id, roundNumber, roundName: roundName.trim() || suggested, scheduledAt: `${date}T${time}`, durationMinutes: duration,
    interviewerId: interviewer?.id, meetingType: where, location: where === "in_person" ? place : null, meetingLink: where === "other" ? link : null, notes,
  }), { after: onClose });
  return (
    <Modal title="Schedule interview" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!candidate && <div>{label("Candidate")}<CandidatePicker value={cand} onPick={setCand} /></div>}
        {cand && <p className="text-xs text-muted">{cand.jobTitle} · {cand.rounds} {cand.rounds === 1 ? "round" : "rounds"} · {cand.done} scheduled so far</p>}
        <div className="grid gap-3 sm:grid-cols-[6rem_1fr]">
          <label>{label("Round")}<input className="input" type="number" min={1} max={10} value={roundNumber} onChange={(e) => setRound(Number(e.target.value))} /></label>
          <label>{label("Round name")}<input className="input" list="rec-round-templates" maxLength={80} placeholder={suggested} value={roundName} onChange={(e) => setRoundName(e.target.value)} /></label>
          <datalist id="rec-round-templates">{templates.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>{label("Date")}<input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>{label("Time (IST)")}<input className="input" type="time" required step={300} value={time} onChange={(e) => setTime(e.target.value)} /></label>
          <label>{label("Duration")}<select className="input" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>{DURATIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}</select></label>
        </div>
        <div>{label("Interviewer")}<PersonPicker label="Interviewer" value={interviewer} onPick={setInterviewer} /></div>
        <fieldset className="space-y-2">
          <legend className="label-xs mb-1.5 block">Meeting type</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
            {googleMeet && <label className="flex items-center gap-1.5"><input type="radio" name="meeting-type" checked={where === "google_meet"} onChange={() => setWhere("google_meet")} /> Google Meet (auto-generated)</label>}
            <label className="flex items-center gap-1.5"><input type="radio" name="meeting-type" checked={where === "other"} onChange={() => setWhere("other")} /> Other link (Zoom / Teams / Meet)</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="meeting-type" checked={where === "in_person"} onChange={() => setWhere("in_person")} /> In person</label>
          </div>
          {where === "google_meet" && <p className="rounded-[8px] bg-green-tint px-3 py-2 text-xs text-brand-green-text">Meet link will be auto-generated. Google Calendar invites the interviewer, the candidate and you.</p>}
          {where === "other" && (
            <>
              <input className="input" aria-label="Meeting link" type="url" placeholder="Paste Google Meet / Zoom / Teams link" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} />
              <p className="text-xs text-muted">Need a Google Meet link? → <a href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer" className="text-primary underline">Create one at meet.google.com/new</a></p>
            </>
          )}
          {where === "in_person" && <input className="input" aria-label="Location" placeholder="e.g. Head office, Conference Room 1" maxLength={200} value={place} onChange={(e) => setPlace(e.target.value)} />}
        </fieldset>
        <label className="block">{label("Notes for the interviewer")}<textarea className="input min-h-20" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
          <button className="btn btn-primary btn-sm" disabled={pending || !cand || !interviewer}>Schedule</button>
        </div>
      </form>
    </Modal>
  );
}

/** Feedback after an interview: text, 1-5 stars, pass / fail / hold. A pass in the last round offers to make the offer. */
export function FeedbackDialog({ interview, onClose, onOffer }: { interview: { id: string; roundName: string; candidateName: string }; onClose: () => void; onOffer?: (candidateId: string) => void }) {
  const { pending, act } = useAct();
  const [feedback, setFeedback] = useState("");
  const [rating, setRating] = useState(0);
  const [outcome, setOutcome] = useState<"pass" | "fail" | "hold">("pass");
  const [noShow, setNoShow] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  if (prompt) {
    return (
      <Modal title="Last round passed" onClose={onClose}>
        <p className="text-sm text-ink">{interview.candidateName} passed the last round. Make them an offer now?</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Later</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onOffer?.(prompt)}>Make offer</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={`Feedback: ${interview.roundName}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => feedbackAction(interview.id, { feedback: noShow ? feedback || "The candidate did not attend." : feedback, rating: noShow ? 1 : rating, outcome: noShow ? "fail" : outcome, status: noShow ? "no_show" : "completed" }), { after: (r) => (r.lastRoundPassed && onOffer ? setPrompt(r.candidateId) : onClose()) }); }}>
        <p className="text-sm text-muted">{interview.candidateName}</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={noShow} onChange={(e) => setNoShow(e.target.checked)} /> The candidate did not attend (no show)</label>
        {!noShow && (
          <>
            <div>{label("Rating")}
              <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} onClick={() => setRating(n)} className="p-1">
                    <Star size={22} className={n <= rating ? "fill-[#f59e0b] text-[#f59e0b]" : "text-subtle"} />
                  </button>
                ))}
              </div></div>
            <div>{label("Outcome")}
              <div className="flex gap-2">{(["pass", "hold", "fail"] as const).map((o) => (
                <label key={o} className={`btn btn-sm ${outcome === o ? "btn-primary" : "btn-ghost"}`}><input type="radio" className="sr-only" checked={outcome === o} onChange={() => setOutcome(o)} />{o === "pass" ? "Pass" : o === "hold" ? "Hold" : "Fail"}</label>
              ))}</div></div>
          </>
        )}
        <label className="block">{label("Feedback")}<textarea className="input min-h-28" maxLength={5000} required={!noShow} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
          <button className="btn btn-primary btn-sm" disabled={pending || (!noShow && (!rating || !feedback.trim()))}>Save feedback</button>
        </div>
      </form>
    </Modal>
  );
}

const addDays = (days: number) => new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

/** Make an offer: salary per annum, joining date, expiry, the candidate's address for the letter, notes. Saved as a draft. */
export function OfferDialog({ candidate, onClose }: { candidate?: { id: string; name: string; jobTitle: string }; onClose: () => void }) {
  const { pending, act } = useAct();
  const [cand, setCand] = useState<{ id: string; name: string; jobTitle: string } | null>(candidate ?? null);
  const [salary, setSalary] = useState("");
  const [joining, setJoining] = useState(addDays(30));
  const [expires, setExpires] = useState(addDays(7));
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <Modal title="Make offer" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => createOfferAction({ candidateId: cand?.id, salary, joiningDate: joining, expiresAt: expires, candidateAddress: address, notes }), { after: onClose }); }}>
        {candidate ? <p className="text-sm text-muted"><b className="text-ink">{candidate.name}</b> · {candidate.jobTitle}</p> : <div>{label("Candidate")}<CandidatePicker value={cand as CandOpt | null} onPick={(c) => setCand(c)} /></div>}
        <label className="block">{label("Salary (₹ per annum)")}<input className="input" type="number" min={1} step="any" required inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>{label("Joining date")}<input className="input" type="date" required value={joining} onChange={(e) => setJoining(e.target.value)} /></label>
          <label>{label("Offer expires on")}<input className="input" type="date" required value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
        </div>
        <label className="block">{label("Candidate's address (on the letter)")}<textarea className="input min-h-16" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
        <label className="block">{label("Additional notes (on the letter)")}<textarea className="input min-h-16" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
          <button className="btn btn-primary btn-sm" disabled={pending || !cand || !salary}>Save offer</button>
        </div>
      </form>
    </Modal>
  );
}
