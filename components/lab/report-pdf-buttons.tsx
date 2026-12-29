"use client";

import { Download, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pdfDownloadHref } from "@/lib/lab/report";
import { PrintPdfButton } from "./print-pdf-button";

/** What a person is told when the form has changes the PDF cannot show: the PDF is drawn from the saved report. */
export const SAVE_FIRST = "Please save the report first. The PDF shows what is saved, not what is still being typed.";
export const SAVE_AMENDMENT_FIRST = "Please save the amendment first. The preview shows what is saved, not what is still being typed.";

/**
 * Preview, Print and Download of a test report: one file, drawn by the server (the ACDRI layout), never the form on the screen. Preview opens
 * it in a new tab, Print hands it to the print dialog, Download saves it. A report that is not issued gives the same file with a "Not issued"
 * mark across every page.
 *
 * While an amendment is under way, Print and Download stay on the issued version the customer holds (and say so on the buttons), and only
 * Preview shows the amendment being prepared. The file shows what is saved, so unsaved changes switch off the buttons that would show them:
 * for an amendment only Preview (the issued version does not depend on what is being typed); otherwise all three.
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
  /** The file Print and Download give is not issued (it carries the mark). */
  pdfNotIssued: boolean;
  /** An amendment is under way: Preview shows it, Print and Download the issued version. */
  previewDiffers: boolean;
  /** The form has changes that are not saved yet. */
  unsaved: boolean;
}) {
  const previewOff = unsaved;
  const printOff = unsaved && !previewDiffers;
  const why = previewDiffers ? SAVE_AMENDMENT_FIRST : SAVE_FIRST;
  return (
    <>
      {previewOff ? (
        <Button type="button" variant="ghost" size="sm" disabled title={why}>
          <Eye className="size-4" aria-hidden /> {previewDiffers ? "Preview amendment (not issued)" : "Preview as PDF"}
        </Button>
      ) : (
        <Button asChild variant="ghost" size="sm">
          <a href={previewHref} target="_blank" rel="noopener">
            <Eye className="size-4" aria-hidden /> {previewDiffers ? "Preview amendment (not issued)" : "Preview as PDF"}
          </a>
        </Button>
      )}
      <PrintPdfButton href={pdfHref} label={previewDiffers ? "Print issued version" : "Print"} disabled={printOff} title={printOff ? why : undefined} />
      {printOff ? (
        <Button type="button" variant="ghost" size="sm" disabled title={why}>
          <Download className="size-4" aria-hidden /> Download PDF
        </Button>
      ) : (
        <Button asChild variant="ghost" size="sm">
          <a href={pdfDownloadHref(pdfHref)} download>
            <Download className="size-4" aria-hidden /> {previewDiffers ? "Download issued version" : "Download PDF"}
          </a>
        </Button>
      )}
      {unsaved ? <span className="basis-full px-2 text-right text-xs text-muted-foreground">{why}</span> : null}
      {pdfNotIssued ? (
        <span className="basis-full px-2 text-right text-xs text-muted-foreground">Not issued yet: the PDF carries a “Not issued” mark on every page.</span>
      ) : previewDiffers ? (
        <span className="basis-full px-2 text-right text-xs text-muted-foreground">Print and Download are the issued version the customer holds. Preview shows the amendment being prepared, marked “Not issued”.</span>
      ) : null}
    </>
  );
}
