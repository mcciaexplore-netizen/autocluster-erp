import Link from "next/link";
import { AttachmentPreview } from "@/components/payadv/finance/attachment-preview";
import { refundChipClass, remarksLabel, type RefundStanding } from "@/lib/payadv/refund/status";
import type { RefundDocumentView } from "@/lib/payadv/refund/view";
import { cn } from "@/lib/utils";

/** The status chip, the same on every list: Waiting (grey), Recommended / Approved (green), Sent back (amber), Rejected (red). */
export function RefundStatusChip({ standing }: { standing: Pick<RefundStanding, "key" | "label"> }) {
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", refundChipClass(standing.key))}>{standing.label}</span>;
}

/**
 * The chip with, under it, the reason (rejected) or remarks (sent back); who sent it back when it was an approval
 * level; and, for the submitter, the "Edit and resubmit" button while it is sent back.
 */
export function RefundStatusCell({ standing, editHref }: { standing: RefundStanding; editHref?: string | null }) {
  return (
    <div className="text-xs">
      <RefundStatusChip standing={standing} />
      {standing.byLevel ? <div className="mt-1 text-muted-foreground">By {standing.decidedByName} ({standing.byLevel})</div> : null}
      {(standing.key === "SENT_BACK" || standing.key === "REJECTED") && standing.remarks ? (
        <div className="mt-1 max-w-[14rem] text-muted-foreground">
          {remarksLabel(standing.key)}: {standing.remarks}
        </div>
      ) : null}
      {standing.key === "SENT_BACK" && editHref ? (
        <Link href={editHref} className="mt-2 inline-flex rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90">
          Edit and resubmit
        </Link>
      ) : null}
    </div>
  );
}

/** The documents of a refund: type, a Preview button (a dialog over the page) and Download. Links go through the permission-checked route. */
export function RefundDocumentLinks({ documents, compact = false }: { documents: readonly RefundDocumentView[]; compact?: boolean }) {
  if (!documents.length) return <span className={cn("text-muted-foreground", compact ? "text-xs" : "text-sm")}>{compact ? "None" : "None attached."}</span>;
  return (
    <ul className={cn("flex flex-col", compact ? "gap-1" : "gap-1.5")}>
      {documents.map((document) => (
        <li key={document.index} className={cn("flex flex-wrap items-center gap-2", compact ? "text-xs" : "text-sm")}>
          <span className="text-muted-foreground">{document.label}:</span>
          <AttachmentPreview fileName={document.fileName} href={document.href} className={cn("font-medium text-primary hover:underline", compact && "max-w-[12rem] truncate")}>
            {document.fileName}
          </AttachmentPreview>
          <a href={document.downloadHref} download={document.fileName} className="text-muted-foreground underline">
            Download
          </a>
        </li>
      ))}
    </ul>
  );
}

const buttonClass = "rounded-md border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted";

/** View / Download of the printable request (the PDF route checks who is asking). */
export function RefundPdfButtons({ pdfHref, pdfDownloadHref, labels = ["View", "Download"] }: { pdfHref: string; pdfDownloadHref: string; labels?: [string, string] }) {
  return (
    <div className="flex items-center gap-2">
      <a href={pdfHref} target="_blank" rel="noreferrer" className={buttonClass}>
        {labels[0]}
      </a>
      <a href={pdfDownloadHref} className={buttonClass}>
        {labels[1]}
      </a>
    </div>
  );
}
