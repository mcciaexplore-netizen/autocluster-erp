"use client";

import { refusedReason, upload } from "@/lib/storage/client";
import { FileText, Loader2, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { registerUpload } from "@/lib/actions/orders";
import { CRM_FILE_ACCEPT, CRM_FILE_HINT, crmContentTypeOf, crmFileProblem, formatFileSize, uploadPath, type BlobEnv, type UploadedFile } from "@/lib/files";
import { UPLOAD_WAIT_TEXT, waitsForUpload } from "@/lib/upload-wait";
import { cn } from "@/lib/utils";

interface Item {
  key: number;
  name: string;
  size: number;
  progress: number | null;
  error: string | null;
}

/**
 * Drag and drop (or choose) one or more files, STEP, IGES and STL drawings included, and upload each straight to private storage.
 * `onUploaded` gets the files that finished. With `multiple={false}` it takes one file at a time.
 * Used for enquiry attachments, certificates and NDAs (kind "CRM": see lib/files.ts for what is allowed).
 */
export function FileDropzone({
  env,
  onUploaded,
  multiple = true,
  disabled,
  hint = CRM_FILE_HINT,
  id: givenId,
  className,
}: {
  env: BlobEnv;
  onUploaded: (files: UploadedFile[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  hint?: string;
  id?: string;
  className?: string;
}) {
  // The box is the label of the hidden file input: without an id of its own, a click on it would do nothing.
  const ownId = useId();
  const id = givenId ?? ownId;
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const counter = useRef(0);
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const busy = items.some((i) => i.progress !== null);
  const patch = (key: number, p: Partial<Item>) => setItems((l) => l.map((i) => (i.key === key ? { ...i, ...p } : i)));

  // The form around this box waits for the upload: saved now, it would be saved without the file. Caught before React sees the click or the Enter key.
  useEffect(() => {
    if (!busy) return;
    const around = box.current?.closest("[role=dialog], form") ?? box.current?.closest("main");
    if (!around) return;
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      toast.info(UPLOAD_WAIT_TEXT, { id: "upload-wait" });
    };
    const onSubmit = (e: Event) => {
      if (e.target instanceof Node && (around.contains(e.target) || e.target.contains(around))) stop(e);
    };
    const onClick = (e: Event) => {
      const b = e.target instanceof Element ? e.target.closest("button") : null;
      if (!b || !around.contains(b)) return;
      if (waitsForUpload({ label: b.innerText || b.getAttribute("aria-label") || "", role: b.getAttribute("role"), opens: b.hasAttribute("aria-haspopup") || b.hasAttribute("aria-expanded") })) stop(e);
    };
    window.addEventListener("submit", onSubmit, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [busy]);

  async function uploadOne(file: File, key: number): Promise<UploadedFile | null> {
    const problem = crmFileProblem(file);
    if (problem) return void patch(key, { progress: null, error: problem }), null;
    try {
      const blob = await upload(uploadPath(env, "CRM", file.name), file, {
        access: "private",
        handleUploadUrl: "/api/files/upload",
        contentType: crmContentTypeOf(file),
        onUploadProgress: (p) => patch(key, { progress: Math.round(p.percentage) }),
      });
      const saved = await registerUpload({ pathname: blob.pathname, fileName: file.name, kind: "CRM" });
      if (!saved.ok) return void patch(key, { progress: null, error: saved.message }), null;
      setItems((l) => l.filter((i) => i.key !== key));
      return saved.data;
    } catch (e) {
      console.error(e);
      patch(key, { progress: null, error: refusedReason(e) ?? "The upload didn't finish. Please check your internet and try again." });
      return null;
    }
  }

  async function take(list: FileList | File[]) {
    const files = [...list].slice(0, multiple ? 20 : 1);
    if (!files.length || disabled) return;
    const batch = files.map((f) => ({ f, key: ++counter.current }));
    setItems((l) => [...l.filter((i) => i.error), ...batch.map(({ f, key }) => ({ key, name: f.name, size: f.size, progress: 0, error: null }))]);
    const done = (await Promise.all(batch.map(({ f, key }) => uploadOne(f, key)))).filter((x): x is UploadedFile => !!x);
    if (done.length) onUploaded(done);
    if (input.current) input.current.value = "";
  }

  return (
    <div ref={box} className={cn("flex flex-col gap-2", className)}>
      <input ref={input} id={id} type="file" accept={CRM_FILE_ACCEPT} multiple={multiple} className="sr-only" disabled={disabled || busy} onChange={(e) => e.target.files && void take(e.target.files)} />
      <label
        htmlFor={id}
        className={cn(
          "flex min-h-20 cursor-pointer items-center gap-3 rounded-xl border border-dashed px-4 py-4 text-sm transition-colors hover:bg-muted/50 focus-within:ring-2 focus-within:ring-ring",
          over && "border-primary bg-primary/5",
          (disabled || busy) && "cursor-wait opacity-80",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy) void take(e.dataTransfer.files);
        }}
      >
        {busy ? <Loader2 className="size-6 shrink-0 animate-spin text-primary" aria-hidden /> : <Upload className="size-6 shrink-0 text-primary" aria-hidden />}
        <span className="flex-1">
          <span className="font-medium text-primary">{multiple ? "Choose files" : "Choose a file"}</span> or drag {multiple ? "them" : "it"} here
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
      </label>
      {items.length ? (
        <ul className="flex flex-col gap-1.5" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", i.error && "border-destructive/50")}>
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(i.size)}</span>
              {i.progress !== null ? <span className="w-10 shrink-0 text-right text-xs font-medium text-primary">{i.progress}%</span> : null}
              {i.error ? (
                <>
                  <span role="alert" className="max-w-[55%] text-xs font-medium text-destructive">
                    {i.error}
                  </span>
                  <button type="button" aria-label={`Dismiss ${i.name}`} onClick={() => setItems((l) => l.filter((x) => x.key !== i.key))} className="text-muted-foreground hover:text-foreground">
                    <X className="size-4" aria-hidden />
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
