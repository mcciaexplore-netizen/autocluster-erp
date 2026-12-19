"use client";

import { History } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { historyAction } from "@/lib/actions/history";
import type { HistoryEntry } from "@/lib/history";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

type Shown = { label: string; entries: HistoryEntry[]; more: boolean } | { error: string };

/**
 * The History pop-up (ACDRI's "rules that apply everywhere"): a button that opens everything the Activity log holds about one record,
 * newest first, with who, when, what changed and the reason. `kind` is a kind listed in lib/history.ts, `id` the record's id there.
 */
export function HistoryButton({ kind, id, name, label = "History" }: { kind: string; id: string; /** what to call the record in the title */ name?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [pending, start] = useTransition();

  const show = () => {
    setOpen(true);
    setShown(null);
    start(async () => {
      const r = await historyAction(kind, id);
      setShown(r.ok ? { label: r.label, entries: r.entries, more: r.more } : { error: r.message });
    });
  };

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={show} aria-label={name ? `${label}: ${name}` : label}>
        <History className="size-4" aria-hidden /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">{name ? `History: ${name}` : "History"}</DialogTitle>
            <DialogDescription>Everything changed here, newest first, with who did it and why.</DialogDescription>
          </DialogHeader>
          {pending || !shown ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : "error" in shown ? (
            <p className="text-sm text-destructive">{shown.error}</p>
          ) : shown.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has been changed here yet.</p>
          ) : (
            <ol className="flex flex-col divide-y">
              {shown.entries.map((e) => (
                <li key={e.id} className="flex flex-col gap-0.5 py-3 wrap-anywhere">
                  <p className="text-xs text-muted-foreground">{when(e.at)} · {e.who}</p>
                  <p className="text-sm">{e.summary}</p>
                </li>
              ))}
              {shown.more ? <li className="py-3 text-xs text-muted-foreground">Older changes are in the Activity log.</li> : null}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
