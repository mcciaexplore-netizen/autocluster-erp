"use client";

import { useState } from "react";

type PreviewProps = { fileName: string; href: string; children?: React.ReactNode; className?: string };

const isImage = (fileName: string) => /\.(jpe?g|png)$/i.test(fileName);

/** A button that opens the document in a large preview (an image, or the PDF in a frame) with a Download link. The address is a signed-in route; no storage address is ever in the page. */
export function AttachmentPreview({ fileName, href, children = "Preview", className }: PreviewProps) {
  const [open, setOpen] = useState(false);
  const image = isImage(fileName);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "font-medium text-primary hover:underline"}>
        {children}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Preview ${fileName}`} onClick={() => setOpen(false)}>
          <div className="flex h-[min(90vh,900px)] w-[min(96vw,1100px)] flex-col overflow-hidden rounded-md bg-card shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
              <p className="truncate text-sm font-medium text-primary">{fileName}</p>
              <div className="flex items-center gap-3">
                <a href={`${href}${href.includes("?") ? "&" : "?"}download=1`} download={fileName} className="text-sm font-medium text-primary hover:underline">
                  Download
                </a>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close preview" className="rounded-md border border-input px-3 py-1 text-sm hover:bg-muted">
                  Close
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 bg-muted p-3">
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element -- a signed-in route, not a static image
                <img src={href} alt={fileName} className="h-full w-full object-contain" />
              ) : (
                <iframe title={`Preview of ${fileName}`} src={href} className="h-full w-full rounded border bg-card" />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Shows the real document straight in the detail page. The modal stays available for a larger view; Download keeps the original file. */
export function InlineAttachmentPreview({ fileName, href, label, meta }: { fileName: string; href: string; label: string; meta?: string }) {
  const image = isImage(fileName);
  return (
    <article className="overflow-hidden rounded-md border bg-card">
      <div className="border-b px-4 py-3">
        <p className="text-sm font-medium text-primary">{label}</p>
        <p className="mt-1 text-xs break-all text-muted-foreground">
          {fileName}
          {meta ? ` · ${meta}` : ""}
        </p>
      </div>
      <div className="h-72 bg-muted p-2">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed-in route, not a static image
          <img src={href} alt={fileName} className="h-full w-full object-contain" />
        ) : (
          <iframe title={`Inline preview of ${fileName}`} src={`${href}#view=FitH`} className="h-full w-full rounded border bg-card" />
        )}
      </div>
      <div className="flex items-center justify-end gap-4 border-t px-4 py-3 text-sm">
        <AttachmentPreview fileName={fileName} href={href}>
          Expand
        </AttachmentPreview>
        <a href={`${href}${href.includes("?") ? "&" : "?"}download=1`} download={fileName} className="font-medium text-primary hover:underline">
          Download
        </a>
      </div>
    </article>
  );
}
