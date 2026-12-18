"use client";

import { Download, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Panel, whenIst } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";

export interface MsmeDocumentRow {
  kind: string;
  label: string;
  help: string;
  accept: string;
  uploaded: { fileName: string; size: number; uploadedAt: string } | null;
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Settings > Payment Desk set-up > Organisation: the two documents attached to the MSME request email, uploaded by an administrator. */
export function MsmeDocumentsForm({ documents }: { documents: MsmeDocumentRow[] }) {
  return (
    <Panel
      title="Documents for the MSME email"
      description="When someone adds a new vendor, they can email the vendor asking for MSME proof. These two documents are attached to that email, and people filling in the form can download them. Up to 4 MB each."
    >
      <div className="flex flex-col divide-y">
        {documents.map((d) => (
          <DocumentRow key={d.kind} doc={d} />
        ))}
      </div>
    </Panel>
  );
}

function DocumentRow({ doc }: { doc: MsmeDocumentRow }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch(`/api/payment-desk/msme-documents/${doc.kind}`, { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (!res.ok) return void toast.error(data?.error ?? "The file could not be saved. Please try again.");
      toast.success(`${doc.label} saved.`);
      router.refresh();
    } catch {
      toast.error("The file could not be uploaded. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium">{doc.label}</p>
        <p className="text-sm text-muted-foreground">{doc.help}</p>
        {doc.uploaded ? (
          <p className="text-sm">
            {doc.uploaded.fileName} ({sizeText(doc.uploaded.size)}), uploaded {whenIst.format(new Date(doc.uploaded.uploadedAt))}
          </p>
        ) : (
          <p className="text-sm font-medium text-destructive">Not uploaded yet. The MSME email can&apos;t be sent until it is.</p>
        )}
      </div>
      <div className="flex shrink-0 gap-2">
        {doc.uploaded ? (
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/payment-desk/msme-documents/${doc.kind}`}>
              <Download className="size-4" /> Download
            </a>
          </Button>
        ) : null}
        <input
          ref={input}
          type="file"
          accept={doc.accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
        <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {doc.uploaded ? "Replace" : "Upload"}
        </Button>
      </div>
    </div>
  );
}
