"use client";

import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cleanReason, REASON_ASK, REASON_MAX, reasonQuestion } from "@/lib/reason";

export interface AskReasonOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  /** The question over the box; by default it follows the button (lib/reason.ts reasonQuestion). */
  question?: string;
}

/**
 * Asks for a reason before an edit, cancellation or backdated change (ACDRI's "rules that apply everywhere").
 * `const [dialog, askReason] = useAskReason(); const reason = await askReason({ title: "..." }); if (!reason) return;` and render {dialog}.
 * Gives back the cleaned reason (at least 5 letters), or null when the person cancels. The server checks it again (lib/reason.ts).
 */
export function useAskReason(): [React.ReactNode, (o: AskReasonOptions) => Promise<string | null>] {
  const [opts, setOpts] = useState<AskReasonOptions | null>(null);
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const resolver = useRef<((v: string | null) => void) | null>(null);

  const ask = useCallback((o: AskReasonOptions) => {
    // Opened on the next tick, outside whatever the caller is in. An async `startTransition` holds back every update made inside it until
    // it finishes, and it can't finish while it waits for this dialog: opened straight away, the dialog would never appear.
    setTimeout(() => {
      setText("");
      setTouched(false);
      setOpts(o);
    }, 0);
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (v: string | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };

  const check = cleanReason(text);
  const showError = touched && !check.ok;
  const dialog = (
    <Dialog open={!!opts} onOpenChange={(o) => !o && close(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{opts?.title}</DialogTitle>
          <DialogDescription>{opts?.description ?? "Every change needs a reason."}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (check.ok) close(check.reason);
          }}
        >
          <label htmlFor="reason-text" className="text-sm font-medium">{opts?.question ?? reasonQuestion(opts?.confirmLabel)}</label>
          <Textarea id="reason-text" autoFocus value={text} maxLength={REASON_MAX + 100} aria-invalid={showError} onChange={(e) => setText(e.target.value)} />
          <p className={showError ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{showError && !check.ok ? check.message : REASON_ASK}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(null)}>Cancel</Button>
            <Button type="submit">{opts?.confirmLabel ?? "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
  return [dialog, ask];
}
