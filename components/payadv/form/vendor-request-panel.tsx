"use client";

import { useMemo, useState } from "react";
import { formatIstDateTime } from "@/lib/payadv/date-time";
import { renderVendorMsmeRequestEmail, type EmailBrand } from "@/lib/payadv/email/templates";
import type { MsmeDocumentLink } from "@/lib/payadv/form/config";
import { computeMsmeRequestDeadline } from "@/lib/payadv/validation/vendor-requests";
import { Field, SelectBox, TextBox } from "./field";
import { FileUploadSlot } from "./file-upload-slot";

const MSME_STATUS_OPTIONS = [
  { value: "MICRO", label: "Micro" },
  { value: "SMALL", label: "Small" },
  { value: "MEDIUM", label: "Medium" },
  { value: "NOT_REGISTERED", label: "Not Registered" },
  { value: "UNKNOWN", label: "Not Sure" },
] as const;

export type MsmeDocumentType = "UDYAM_CERTIFICATE" | "NON_MSME_DECLARATION";

/** Who else is copied on the MSME email, besides the submitter: the organisation's own extra addresses (its settings). */
const ccSentence = (cc: readonly string[]) => (cc.length ? `you and ${cc.join(", ")}` : "you");

export function VendorRequestPanel({
  payeeName,
  submittedByName,
  submittedByEmail,
  vendorEmail,
  onVendorEmailChange,
  vendorEmailError,
  msmeStatus,
  onMsmeStatusChange,
  msmeDocument,
  onMsmeDocumentChange,
  documentType,
  onDocumentTypeChange,
  msmeEmailSentAt,
  onEmailSent,
  msme,
  today,
  msmeEmailUrl,
  maxFileMb,
}: {
  payeeName: string;
  submittedByName: string;
  submittedByEmail: string;
  vendorEmail: string;
  onVendorEmailChange: (value: string) => void;
  vendorEmailError?: string;
  msmeStatus: string;
  onMsmeStatusChange: (value: string) => void;
  msmeDocument: File[];
  onMsmeDocumentChange: (files: File[]) => void;
  documentType: MsmeDocumentType;
  onDocumentTypeChange: (value: MsmeDocumentType) => void;
  /** ISO timestamp once "Send Email" has succeeded, else null. */
  msmeEmailSentAt: string | null;
  onEmailSent: (sentAt: string, messageId: string | null) => void;
  /** The organisation's letterhead for the preview, and the extra addresses it copies on this email. */
  msme: { brand: EmailBrand; cc: string[]; documents?: MsmeDocumentLink[] };
  /** Today in India (the deadline is 7 days from it). */
  today: string;
  msmeEmailUrl: string;
  maxFileMb: number;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const vendorNameForEmail = payeeName.trim() || "[Vendor Name]";
  const submitterNameForEmail = submittedByName.trim() || "[Your Name]";
  const { subject, html } = useMemo(
    () => renderVendorMsmeRequestEmail({ vendorName: vendorNameForEmail, submitterName: submitterNameForEmail, deadline: computeMsmeRequestDeadline(today) }, msme.brand),
    [vendorNameForEmail, submitterNameForEmail, today, msme.brand],
  );

  const documents = msme.documents ?? [];
  // The email attaches both reference documents: until the administrator has uploaded them it can't be sent.
  const missingDocument = documents.find((d) => d.missing)?.missing ?? null;
  const canSend = vendorEmail.trim().length > 0 && !vendorEmailError && !missingDocument;

  async function sendEmail() {
    setSendError(null);
    setSending(true);
    try {
      const res = await fetch(msmeEmailUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendorName: vendorNameForEmail, vendorEmail: vendorEmail.trim(), submitterName: submitterNameForEmail, submitterEmail: submittedByEmail }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSendError(data?.error ?? "Could not send the email. Please try again.");
        return;
      }
      onEmailSent(data.sentAt, data.messageId ?? null);
    } catch {
      setSendError("Could not send the email. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-6 rounded-md border border-primary/20 bg-primary/5 p-4">
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="Vendor Email" required htmlFor="vendorRequestVendorEmail" error={vendorEmailError} help="Required - the MSME request email is sent here.">
          <TextBox id="vendorRequestVendorEmail" type="email" value={vendorEmail} onChange={(e) => onVendorEmailChange(e.target.value)} hasError={!!vendorEmailError} />
        </Field>
        <Field label="MSME Status" help="Optional - fill this in if you already know it.">
          <SelectBox value={msmeStatus} onChange={(e) => onMsmeStatusChange(e.target.value)}>
            {MSME_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectBox>
        </Field>
      </div>

      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm leading-relaxed text-destructive">
        <strong>
          You must submit the vendor&apos;s Udyam Registration Certificate or signed Non-MSME Declaration. The Accounts team will not approve this vendor without one of these documents. Submissions
          missing this will be sent back for resubmission.
        </strong>
      </div>

      <div className="flex flex-col gap-2">
        <FileUploadSlot label="MSME Document (Udyam Certificate or Non-MSME Declaration)" allowImages maxFiles={1} maxFileMb={maxFileMb} files={msmeDocument} onChange={onMsmeDocumentChange} />
        {msmeDocument.length === 1 ? (
          <div className="flex items-center gap-4 text-sm text-primary">
            <span className="font-medium">This document is:</span>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={documentType === "UDYAM_CERTIFICATE"} onChange={() => onDocumentTypeChange("UDYAM_CERTIFICATE")} />
              Udyam Certificate
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={documentType === "NON_MSME_DECLARATION"} onChange={() => onDocumentTypeChange("NON_MSME_DECLARATION")} />
              Non-MSME Declaration
            </label>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">Already have the vendor&apos;s certificate or declaration in hand? Attach it above and skip the email below entirely.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-primary/20 bg-card p-4">
        <p className="text-sm font-medium text-primary">Don&apos;t have the document yet? Email the vendor</p>
        <p className="text-xs text-muted-foreground">
          This sends the statutory MSME request notice directly to the vendor, with the MCA Notification and Declaration Template attached, CC&apos;d to {ccSentence(msme.cc)} for the record.
        </p>
        {documents.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {documents.map((d) => (
              <li key={d.kind}>
                {d.url ? (
                  <a href={d.url} className="font-medium text-primary underline underline-offset-2">
                    Download the {d.label}
                  </a>
                ) : d.missing ? (
                  <span className="text-muted-foreground">
                    {d.label}: not available yet. {d.missing}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {missingDocument ? <p className="text-sm font-medium text-destructive">The email can&apos;t be sent yet. {missingDocument}</p> : null}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setPreviewOpen((open) => !open)}
            disabled={!canSend}
            className="w-fit rounded-md border border-primary bg-card px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-50"
          >
            {previewOpen ? "Hide preview" : "Preview MSME Request Email"}
          </button>
        </div>

        {previewOpen ? (
          <div className="flex flex-col gap-3 rounded-md border border-border bg-muted p-3">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-foreground">
              <dt className="font-medium uppercase tracking-wide text-muted-foreground">To</dt>
              <dd>{vendorEmail || "(enter vendor email above)"}</dd>
              <dt className="font-medium uppercase tracking-wide text-muted-foreground">CC</dt>
              <dd>{[submittedByEmail || "(your email)", ...msme.cc].join(", ")}</dd>
              <dt className="font-medium uppercase tracking-wide text-muted-foreground">Subject</dt>
              <dd>{subject}</dd>
            </dl>
            <iframe title="MSME request email preview" srcDoc={html} className="h-[420px] w-full rounded-md border border-border bg-white" />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={sendEmail} disabled={!canSend || sending} className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                {sending ? "Sending…" : "Send Email"}
              </button>
              {sendError ? <p className="text-sm font-medium text-destructive">{sendError}</p> : null}
            </div>
          </div>
        ) : null}

        {msmeEmailSentAt ? (
          <p className="text-sm font-medium text-success">
            Email sent to {vendorEmail}, CC&apos;d to {ccSentence(msme.cc)}, on {formatIstDateTime(msmeEmailSentAt)}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
