"use client";

import { FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { ImportDialog } from "@/components/payadv/masters/import-dialog";
import { Button } from "@/components/ui/button";

/** The "Import from Excel" button of the Staff and Vendors pages: opens the import dialog. */
export function ImportButton({ kind }: { kind: "staff" | "vendors" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="lg" onClick={() => setOpen(true)}>
        <FileSpreadsheet aria-hidden /> Import from Excel
      </Button>
      <ImportDialog kind={kind} open={open} onOpenChange={setOpen} />
    </>
  );
}
