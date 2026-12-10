"use client";

import { useState } from "react";
import { isImageFile } from "@/lib/payadv/finance/files";
import { cn } from "@/lib/utils";

/**
 * Opens an attachment in a large preview (a dialog). Files are always served by /api/payment-desk/attachments/[id], which checks who
 * is asking on every request: no storage address is ever put in the page. Port of the original AttachmentPreview.
 */
export function AttachmentPreview({ fileName, href, children = "Preview", className }: { fileName: string; href: string; children?: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "font-medium text-primary hover:underline"}>
        {children}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Preview ${fileName}`} onClick={() => setOpen(false)}>
          <div className="flex h-[min(90vh,900px)] w-[min(96vw,1100px)] flex-col overflow-hidden rounded-xl bg-card shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
              <p className="truncate text-sm font-medium text-primary">{fileName}</p>
              <div className="flex items-center gap-3">
                <a href={`${href}?download=1`} download={fileName} className="text-sm font-medium text-primary hover:underline">
                  Download
                </a>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close preview" className="rounded-md border px-3 py-1 text-sm text-muted-foreground hover:bg-muted">
                  Close
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 bg-muted p-3">
              {isImageFile(fileName) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={href} alt={fileName} className="h-full w-full object-contain" />
              ) : (
                <iframe title={`Preview of ${fileName}`} src={href} className="h-full w-full rounded border bg-white" />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** The real document shown right in the page; the dialog gives a larger view and Download keeps the original file. */
export function InlineAttachmentPreview({ fileName, href, label, meta }: { fileName: string; href: string; label: string; meta?: string }) {
  return (
    <article className="overflow-hidden rounded-xl border bg-card">
      <div className="border-b px-4 py-3">
        <p className="text-sm font-medium text-primary">{label}</p>
        <p className="mt-1 text-xs break-all text-muted-foreground">
          {fileName}
          {meta ? ` · ${meta}` : ""}
        </p>
      </div>
      <div className="h-72 bg-muted p-2">
        {isImageFile(fileName) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={href} alt={fileName} className="h-full w-full object-contain" />
        ) : (
          <iframe title={`Inline preview of ${fileName}`} src={`${href}#view=FitH`} className="h-full w-full rounded border bg-white" />
        )}
      </div>
      <div className="flex items-center justify-end gap-4 border-t px-4 py-3 text-sm">
        <AttachmentPreview fileName={fileName} href={href}>
          Expand
        </AttachmentPreview>
        <a href={`${href}?download=1`} download={fileName} className={cn("font-medium text-primary hover:underline")}>
          Download
        </a>
      </div>
    </article>
  );
}
