"use client";

import Link from "next/link";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAct } from "@/components/projects/ui";
import { VendorReportList } from "@/components/projects/vendor-report-list";
import { Panel } from "@/components/quotations/ui";
import type { VendorReportFile } from "@/db/vendor-report-writer";
import { addGrnReportAction } from "@/lib/actions/purchase-grn";
import type { BlobEnv } from "@/lib/files";

/** On a goods receipt of an outsourced project: the vendor's report that came with the goods. It is kept on the project. */
export function GrnVendorReport({ grnId, data, uploadEnv }: { grnId: string; data: { project: { id: string; ref: string }; files: VendorReportFile[]; canAdd: boolean; seesProject: boolean }; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  return (
    <Panel title="Vendor's report" className="mt-6">
      <p className="mb-3 text-sm text-muted-foreground">
        Kept on project {data.seesProject ? <Link href={`/projects/${data.project.id}`} className="font-medium text-primary underline-offset-4 hover:underline">{data.project.ref}</Link> : data.project.ref}, and offered there when the material goes out to the customer.
      </p>
      {data.files.length ? <VendorReportList files={data.files} /> : <p className="text-sm text-muted-foreground">No report has been added yet.</p>}
      {data.canAdd ? (
        <div className="mt-3">
          <FileDropzone env={uploadEnv} disabled={pending} onUploaded={(f) => f.length && run(() => addGrnReportAction(grnId, f.map((x) => x.id)), "The vendor's report is added.")} />
        </div>
      ) : null}
    </Panel>
  );
}
