"use client";

import { FileText } from "lucide-react";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { VendorReportFile } from "@/db/vendor-report-writer";
import { Button } from "@/components/ui/button";

/** The vendor's report files of an outsourced job, to open or download. */
export function VendorReportList({ files, onRemove, pending }: { files: VendorReportFile[]; onRemove?: (f: VendorReportFile) => void; pending?: boolean }) {
  return (
    <ul className="flex flex-col gap-2">
      {files.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
          <span className="min-w-0">
            <a href={`/api/files/${f.fileId}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
              <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{f.name}</span>
            </a>
            <span className="block text-muted-foreground">
              Added by {f.addedByName} on {formatDate(todayInIndia(new Date(f.addedAt)))}
              {f.cameWith ? `, with ${f.cameWith}` : ""}
            </span>
          </span>
          {onRemove ? (
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => onRemove(f)}>
              Remove
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
