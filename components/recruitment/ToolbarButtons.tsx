"use client";

import { useState } from "react";
import { OfferDialog, ScheduleInterviewDialog } from "./Dialogs";

/** "Schedule interview" on Interviews (pick the candidate in the dialog). */
export function ScheduleButton({ templates, googleMeet = false }: { templates: string[]; googleMeet?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Schedule interview</button>
      {open && <ScheduleInterviewDialog templates={templates} googleMeet={googleMeet} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "Create offer" on Offers (pick the candidate in the dialog). */
export function CreateOfferButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Create offer</button>
      {open && <OfferDialog onClose={() => setOpen(false)} />}
    </>
  );
}
