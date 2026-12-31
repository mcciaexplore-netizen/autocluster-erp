"use client";

import { FileDropzone } from "@/components/common/file-dropzone";
import type { FileRef } from "@/lib/admin/views";
import type { BlobEnv } from "@/lib/files";

/** One optional file on an Admin form (a bill, a voucher, a photo), uploaded with the drag-and-drop box. Shows the chosen file with a Remove button. */
export function AdminFileField({ env, file, setFile, id, label, hint }: { env: BlobEnv; file: FileRef | null; setFile: (f: FileRef | null) => void; id: string; label: string; hint: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-base font-medium">
        {label} <span className="font-normal text-muted-foreground">(optional)</span>
      </span>
      {file ? (
        <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} className="text-muted-foreground hover:text-foreground">
            Remove
          </button>
        </p>
      ) : null}
      <FileDropzone env={env} multiple={false} id={id} onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint={hint} />
    </div>
  );
}
