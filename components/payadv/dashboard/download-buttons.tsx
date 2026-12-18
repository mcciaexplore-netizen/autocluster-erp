"use client";

import { useEffect, useRef, useState } from "react";
import { AttachmentPreview } from "@/components/payadv/dashboard/attachment-preview";
import { attachmentPath } from "@/lib/payadv/links";

export type SubmissionAttachment = { id: string; fileName: string };

const buttonClass = "relative inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-primary px-2 py-2 text-xs font-medium text-primary hover:bg-primary/5";
const disabledClass = "relative inline-flex cursor-not-allowed items-center gap-1 whitespace-nowrap rounded-md border border-input px-2 py-2 text-xs font-medium text-muted-foreground/60";
const menuItemClass = "block w-full truncate px-3 py-2 text-left text-xs text-primary hover:bg-primary/5";

const EyeIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5Z" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);
const DownloadIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 13.5h11" />
  </svg>
);

/**
 * The Download column of My requests and Team: [View] [Download] | [Download {document}]. Files are served by the signed-in
 * attachment route, which checks who may see the request on every call; no storage address is ever in the page. One attachment:
 * a direct action. Several: each button opens a small list of file names inside the cell (never a floating popover the table's
 * scroll box could clip). None: both buttons stay in place, disabled, with a "No attachment" tooltip.
 */
export function SubmissionDownloadButtons({ attachments, pdfHref, pdfLabel }: { attachments: SubmissionAttachment[]; pdfHref: string; pdfLabel: string }) {
  const [menu, setMenu] = useState<"view" | "download" | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menu]);

  const fileHref = (a: SubmissionAttachment) => attachmentPath(a.id);
  const downloadHref = (a: SubmissionAttachment) => `${fileHref(a)}?download=1`;
  const toggle = (next: "view" | "download") => setMenu((current) => (current === next ? null : next));
  const suffix = attachments.length > 1 ? ` (${attachments.length})` : "";

  return (
    <div ref={rootRef} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 md:flex-nowrap">
        <div role="group" aria-label="Attachment" className="flex gap-1.5">
          {attachments.length === 0 ? (
            <>
              <span title="No attachment">
                <button type="button" disabled aria-label="View Attachment (no attachment)" className={disabledClass}>
                  <EyeIcon />
                  View
                </button>
              </span>
              <span title="No attachment">
                <button type="button" disabled aria-label="Download Attachment (no attachment)" className={disabledClass}>
                  <DownloadIcon />
                  Download
                </button>
              </span>
            </>
          ) : attachments.length === 1 ? (
            <>
              <span title="View Attachment" className="inline-flex">
                <AttachmentPreview fileName={attachments[0].fileName} href={fileHref(attachments[0])} className={buttonClass}>
                  <EyeIcon />
                  <span aria-hidden="true">View</span>
                  <span className="sr-only">View Attachment</span>
                </AttachmentPreview>
              </span>
              <a href={downloadHref(attachments[0])} download={attachments[0].fileName} title="Download Attachment" aria-label="Download Attachment" className={buttonClass}>
                <DownloadIcon />
                Download
              </a>
            </>
          ) : (
            <>
              <button type="button" aria-expanded={menu === "view"} aria-haspopup="true" onClick={() => toggle("view")} title={`View Attachment${suffix}`} aria-label={`View Attachment${suffix}`} className={buttonClass}>
                <EyeIcon />
                View{suffix} <span aria-hidden="true">▾</span>
              </button>
              <button type="button" aria-expanded={menu === "download"} aria-haspopup="true" onClick={() => toggle("download")} title={`Download Attachment${suffix}`} aria-label={`Download Attachment${suffix}`} className={buttonClass}>
                <DownloadIcon />
                Download{suffix} <span aria-hidden="true">▾</span>
              </button>
            </>
          )}
        </div>
        <span aria-hidden="true" className="hidden h-6 w-px bg-input md:block" />
        <a href={pdfHref} download className={buttonClass}>
          {pdfLabel}
        </a>
      </div>
      {menu && attachments.length > 1 ? (
        <div role="menu" aria-label={menu === "view" ? "View an attachment" : "Download an attachment"} onKeyDown={(event) => event.key === "Escape" && setMenu(null)} className="max-w-xs overflow-hidden rounded-md border bg-card shadow-sm">
          {attachments.map((a) =>
            menu === "view" ? (
              <AttachmentPreview key={a.id} fileName={a.fileName} href={fileHref(a)} className={menuItemClass}>
                {a.fileName}
              </AttachmentPreview>
            ) : (
              <a key={a.id} role="menuitem" href={downloadHref(a)} download={a.fileName} className={menuItemClass}>
                {a.fileName}
              </a>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
