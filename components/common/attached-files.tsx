"use client";

import { FileText } from "lucide-react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Button } from "@/components/ui/button";
import type { BlobEnv } from "@/lib/files";

export interface AttachedFile {
  id: string;
  name: string;
}

/** Uploaded files, to open; with `onRemove` each can be taken off. */
export function AttachedFiles({ files, onRemove, disabled }: { files: AttachedFile[]; onRemove?: (f: AttachedFile) => void; disabled?: boolean }) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {files.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-2">
          <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
            <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{f.name}</span>
          </a>
          {onRemove ? (
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onRemove(f)}>
              Remove
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A drag-and-drop box in a form that is not saved yet, with what was added so far. */
export function FilesToAttach({ label, env, files, onChange }: { label: string; env: BlobEnv; files: AttachedFile[]; onChange: (f: AttachedFile[]) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">{label}</p>
      <AttachedFiles files={files} onRemove={(f) => onChange(files.filter((x) => x.id !== f.id))} />
      <FileDropzone env={env} onUploaded={(f) => onChange([...files, ...f.filter((x) => !files.some((y) => y.id === x.id)).map((x) => ({ id: x.id, name: x.name }))])} />
    </div>
  );
}
