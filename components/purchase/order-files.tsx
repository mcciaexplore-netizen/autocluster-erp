"use client";

import { AttachedFiles } from "@/components/common/attached-files";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { useAct } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { addOrderFilesAction, removeOrderFileAction } from "@/lib/actions/purchase-orders";
import type { BlobEnv } from "@/lib/files";

/** The files kept with a vendor's purchase order (the signed copy, the vendor's acceptance, a drawing). They are not printed on the order. */
export function OrderFiles({ orderId, data, uploadEnv }: { orderId: string; data: { files: { id: string; name: string }[]; canEdit: boolean }; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  if (!data.files.length && !data.canEdit) return null;
  const remove = async (f: { id: string; name: string }) => {
    const reason = await askReason({ title: `Remove ${f.name}?`, description: "History keeps its name.", confirmLabel: "Remove the file" });
    if (reason) run(() => removeOrderFileAction(orderId, f.id, reason), "The file is removed.");
  };
  return (
    <Panel title="Files" className="mt-6">
      {dialog}
      <p className="mb-3 text-sm text-muted-foreground">The signed order, the vendor&apos;s acceptance or a drawing. They are kept here and not printed on the order.</p>
      <AttachedFiles files={data.files} onRemove={data.canEdit ? remove : undefined} disabled={pending} />
      {data.canEdit ? (
        <div className="mt-3">
          <FileDropzone env={uploadEnv} disabled={pending} onUploaded={(f) => f.length && run(() => addOrderFilesAction(orderId, f.map((x) => x.id)), "Added.")} />
        </div>
      ) : null}
    </Panel>
  );
}
