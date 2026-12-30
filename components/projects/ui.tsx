"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ActionResult } from "@/lib/actions/run-action";
import { cn } from "@/lib/utils";

export const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Runs a server action, shows what came back as a message, and refreshes the page on success. */
export function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  function run<T>(fn: () => Promise<ActionResult<T>>, okMessage?: string, after?: (data: T) => void, onRefused?: (message: string) => boolean) {
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        // `onRefused` may deal with a refusal itself (true): then no message is shown.
        if (!onRefused?.(r.message)) toast.error(r.message);
        return;
      }
      if (okMessage) toast.success(okMessage);
      after?.(r.data);
      router.refresh();
    });
  }
  return { pending, run };
}

/** A small dialog with a form inside. The caller owns the fields; this holds the frame and the buttons. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel = "Save",
  pending,
  onSubmit,
  children,
  wide,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  submitLabel?: string;
  pending?: boolean;
  onSubmit: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("max-h-[90vh] overflow-y-auto", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const fieldCls = "h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 py-2 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60";

const TONE: Record<string, string> = {
  ok: "border-emerald-300 bg-emerald-100 text-emerald-900",
  soon: "border-amber-300 bg-amber-100 text-amber-900",
  late: "border-red-300 bg-red-100 text-red-900",
  hold: "border-amber-300 bg-amber-100 text-amber-900",
  cancelled: "border-neutral-300 bg-neutral-200 text-neutral-800",
  closed: "border-sky-300 bg-sky-100 text-sky-900",
  special: "border-red-300 bg-red-100 text-red-900",
  info: "border-sky-300 bg-sky-100 text-sky-900",
  plain: "border-neutral-300 bg-neutral-100 text-neutral-700",
};

/** A small label chip (status, promise date state, special issue...). */
export function Tag({ tone = "plain", children, className }: { tone?: keyof typeof TONE; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", TONE[tone], className)}>{children}</span>;
}

export const STATUS_TAG: Record<string, { label: string; tone: keyof typeof TONE }> = {
  ACTIVE: { label: "Active", tone: "ok" },
  ON_HOLD: { label: "On hold", tone: "hold" },
  CANCELLED: { label: "Cancelled", tone: "cancelled" },
  CLOSED: { label: "Closed", tone: "closed" },
};

export function PromiseTag({ promise }: { promise: { label: string; tone: "ok" | "soon" | "late" } | null }) {
  return promise ? <Tag tone={promise.tone}>{promise.label}</Tag> : null;
}
