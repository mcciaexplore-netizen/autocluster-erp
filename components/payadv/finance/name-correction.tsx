"use client";

import { useState } from "react";
import { useFinanceAction } from "@/components/payadv/finance/use-finance-action";
import { correctVerifierAction } from "@/lib/payadv/actions/finance";

/**
 * Narrow "fix the name only" action for an already-Verified request: NOT a general undo. The names to choose from are the
 * organisation's own people who may verify. It does not touch the verification time and does not e-mail the submitter again.
 */
export function NameCorrectionAction({ requestId, currentName, options }: { requestId: string; currentName: string; options: readonly string[] }) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(currentName);
  const { pending, error, setError, run } = useFinanceAction();

  function save() {
    if (selected === currentName) {
      setEditing(false);
      return;
    }
    run(() => correctVerifierAction(requestId, selected), () => setEditing(false));
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setSelected(options.includes(currentName) ? currentName : (options[0] ?? currentName));
          setError(null);
          setEditing(true);
        }}
        className="text-xs font-medium text-primary hover:underline"
      >
        Correct name
      </button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select value={selected} onChange={(event) => setSelected(event.target.value)} className="rounded-md border bg-background px-2 py-1 text-xs" disabled={pending} aria-label="Verified by">
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <button type="button" onClick={save} disabled={pending} className="text-xs font-medium text-primary hover:underline disabled:opacity-50">
        {pending ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setError(null);
        }}
        disabled={pending}
        className="text-xs text-muted-foreground hover:underline"
      >
        Cancel
      </button>
      {error ? <span className="text-xs font-medium text-[#b3261e]">{error}</span> : null}
    </span>
  );
}
