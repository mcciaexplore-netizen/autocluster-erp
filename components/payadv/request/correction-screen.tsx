import { RequestForm } from "@/components/payadv/form/request-form";
import type { Correction } from "@/lib/payadv/form/correction";

/**
 * The "Correct and Resubmit" screen of a request that was sent back (port of the original's app/edit/[token]/page.tsx:93-125):
 * the request's number, the heading, the remarks Finance wrote, then the same form with the saved values filled in. It is used by
 * the signed-in page and by the emailed-link page.
 */
export function CorrectionScreen({ correction }: { correction: Correction }) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 py-2">
      <header className="border-b pb-6">
        <p className="text-xs font-medium tracking-wide text-muted-foreground">
          {correction.displayNo}
          {correction.internalRef ? ` (Internal Ref. ${correction.internalRef})` : ""}
        </p>
        <h1 className="font-title text-3xl text-primary">{correction.heading}</h1>
      </header>

      <div className="rounded-md border border-highlight/40 bg-highlight/10 p-4 text-sm text-highlight-foreground">
        <p className="font-medium">Remarks from Finance &amp; Accounts</p>
        <p className="mt-1">{correction.remarks}</p>
      </div>

      <RequestForm config={correction.config} prefill={correction.prefill} existingAttachments={correction.existingAttachments} existingItemAttachments={correction.existingItemAttachments} />
    </div>
  );
}
