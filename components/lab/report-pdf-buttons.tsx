"use client";

import { Download, Eye } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PrintPdfButton } from "./print-pdf-button";

/** What a person is told when the form has changes the PDF cannot show: the PDF is drawn from the saved report. */
export const SAVE_FIRST = "Please save the report first. The PDF shows what is saved, not what is still being typed.";

/**
 * Preview, Print and PDF of a test report: one file, drawn by the server (the ACDRI layout), never the form on the screen. Preview opens it in
 * a new tab; Print hands it to the print dialog; PDF opens it to save. A report that is not issued gives the same file with a "Not issued"
 * mark across every page. While an amendment is under way Print and PDF stay on the issued version the customer holds, and Preview shows the
 * amendment being prepared. The file shows what is saved, so a form with unsaved changes asks to be saved first.
 */
export function ReportPdfButtons({
  pdfHref,
  previewHref,
  pdfNotIssued,
  previewDiffers,
  unsaved,
}: {
  pdfHref: string;
  previewHref: string;
  /** The file Print and PDF give is not issued (it carries the mark). */
  pdfNotIssued: boolean;
  /** Preview shows something else than Print and PDF: the amendment being prepared. */
  previewDiffers: boolean;
  /** The form has changes that are not saved yet. */
  unsaved: boolean;
}) {
  const guard = () => (unsaved ? SAVE_FIRST : null);
  const open = (e: React.MouseEvent) => {
    if (!unsaved) return;
    e.preventDefault();
    toast.error(SAVE_FIRST);
  };
  return (
    <>
      <Button asChild variant="ghost" size="sm">
        <a href={previewHref} target="_blank" rel="noopener" onClick={open}>
          <Eye className="size-4" aria-hidden /> Preview as PDF
        </a>
      </Button>
      <PrintPdfButton href={pdfHref} guard={guard} />
      <Button asChild variant="ghost" size="sm">
        <Link href={pdfHref} prefetch={false} onClick={open}>
          <Download className="size-4" aria-hidden /> PDF
        </Link>
      </Button>
      {pdfNotIssued ? (
        <span className="basis-full px-2 text-right text-xs text-muted-foreground">Not issued yet: the PDF carries a “Not issued” mark on every page.</span>
      ) : previewDiffers ? (
        <span className="basis-full px-2 text-right text-xs text-muted-foreground">Preview shows the amendment being prepared (marked “Not issued”). Print and PDF are the issued version the customer holds.</span>
      ) : null}
    </>
  );
}
