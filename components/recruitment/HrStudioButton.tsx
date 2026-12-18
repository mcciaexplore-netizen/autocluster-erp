"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/recruitment/host/Modal";
import { addToHrStudioAction, hrStudioChoicesAction } from "@/lib/recruitment/actions/admin";
import type { HrStudioChoices } from "@/lib/hr-link/employee";

/**
 * "Add to HR Studio" on a HIRED candidate (HR and the ERP Admin only: the server action checks again). A small dialog asks the two things
 * HR Studio needs that Recruitment cannot know: which of HR Studio's own departments (the one named like the candidate's department is
 * picked; none is ever added) and the joining date (the accepted offer's, else today). Everything else is HR Studio's own defaults.
 * Pay is not copied, and no HR Studio login is made.
 */
const label = (t: string) => <span className="label-xs mb-1.5 block">{t}</span>;

type Loaded = { choices: HrStudioChoices; joiningDate: string; fromOffer: boolean };

export function AddToHrStudioButton({ candidate }: { candidate: { id: string; name: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Add to HR Studio</button>
      {open && <AddToHrStudioDialog candidate={candidate} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddToHrStudioDialog({ candidate, onClose }: { candidate: { id: string; name: string }; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [department, setDepartment] = useState("");
  const [joining, setJoining] = useState("");
  const [done, setDone] = useState<{ state: "created" | "already"; employeeName: string; department: string } | null>(null);

  useEffect(() => {
    let live = true;
    void hrStudioChoicesAction(candidate.id).then((r) => {
      if (!live) return;
      if (!r.ok) return setError(r.error);
      setLoaded(r.data);
      setJoining(r.data.joiningDate);
      if (r.data.choices.state === "out") setDepartment(r.data.choices.suggested ?? "");
    }).catch(() => live && setError("Something went wrong. Please try again."));
    return () => { live = false; };
  }, [candidate.id]);

  const submit = () => {
    setError(null);
    start(async () => {
      const r = await addToHrStudioAction(candidate.id, { department, joiningDate: joining });
      if (!r.ok) return setError(r.error);
      setDone(r.data);
    });
  };
  // The page behind is redrawn when the dialog is closed, not before: once the person is in HR Studio the page drops this button (and
  // this dialog with it), which would take the success message away.
  const choices = loaded?.choices;
  const close = () => {
    if (done || choices?.state === "in") router.refresh(); // either way the person is in HR Studio now, so the page should say so
    onClose();
  };

  return (
    <Modal title="Add to HR Studio" onClose={close}>
      <div className="space-y-3" data-hr-studio-dialog>
        <p className="text-sm text-muted"><b className="text-ink">{candidate.name}</b> becomes an employee record in HR Studio. HR Studio keeps its employee records (they can be ended, not deleted), so check the details first.</p>
        {done ? (
          <p role="status" className="rounded-[10px] border border-green-tint-line bg-green-tint px-3 py-2 text-sm text-brand-green-text">
            {done.state === "already"
              ? `Already in HR Studio as ${done.employeeName}. Nothing was changed.`
              : `${done.employeeName} was added to HR Studio (${done.department}). Set their pay in HR Studio, and create their login there if they need one.`}
          </p>
        ) : !loaded && !error ? (
          <p className="text-sm text-subtle">Looking in HR Studio…</p>
        ) : choices?.state === "in" ? (
          <p role="status" className="rounded-[10px] border border-green-tint-line bg-green-tint px-3 py-2 text-sm text-brand-green-text">Already in HR Studio as {choices.employeeName}. Nothing was changed.</p>
        ) : choices?.state === "unavailable" ? (
          <p role="alert" className="rounded-[10px] border border-red-tint-line bg-red-tint px-3 py-2 text-sm text-brand-red">{choices.message}</p>
        ) : choices?.state === "out" ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="block">{label("HR Studio department")}
              <select className="input" required value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="" disabled>Choose a department</option>
                {choices.departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <span className="mt-1 block text-xs text-subtle">{choices.suggested ? "Picked because it has the same name as the candidate's department." : "None has the same name as the candidate's department. Departments are added in HR Studio, not here."}</span>
            </label>
            <label className="block">{label("Joining date")}
              <input className="input" type="date" required value={joining} onChange={(e) => setJoining(e.target.value)} />
              <span className="mt-1 block text-xs text-subtle">{loaded?.fromOffer ? "From the accepted offer." : "No accepted offer: today."}</span>
            </label>
            <p className="text-xs text-subtle">The designation is the job title and the contact is the phone number from the application. Pay is not copied and no login is created: do both in HR Studio.</p>
          </form>
        ) : null}
        {error && <p role="alert" className="rounded-[10px] border border-red-tint-line bg-red-tint px-3 py-2 text-sm text-brand-red">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={close}>{done || choices?.state === "in" ? "Done" : "Close"}</button>
          {!done && choices?.state === "out" && <button type="button" className="btn btn-primary btn-sm" disabled={pending || !department || !joining} onClick={submit}>{pending ? "Adding…" : "Add to HR Studio"}</button>}
        </div>
      </div>
    </Modal>
  );
}
