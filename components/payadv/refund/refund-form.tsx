"use client";

import { upload } from "@/lib/storage/client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, Notice, Section, SelectBox, TextArea, TextBox } from "@/components/payadv/form/field";
import { FileUploadSlot } from "@/components/payadv/form/file-upload-slot";
import { pendingUploadPath } from "@/lib/payadv/attachments/client-upload";
import type { DocumentRuleRow } from "@/lib/payadv/attachments/document-rules";
import { BLOB_NOT_SET_MESSAGE } from "@/lib/blob";
import { resolveAuthorityByName } from "@/lib/payadv/refund/authority-name";
import { refundDocumentLabel, refundSlotLabel } from "@/lib/payadv/refund/documents";

type ValueKey =
  | "payeeName"
  | "payeeAddress"
  | "payeeContactPerson"
  | "payeeContactPhone"
  | "payeeEmail"
  | "payeeGstin"
  | "payeeUdyamNumber"
  | "basicAmount"
  | "gstAmount"
  | "natureOfExpenditure"
  | "fromDate"
  | "bankName"
  | "beneficiaryName"
  | "bankAccountNo"
  | "bankIfsc"
  | "enclosures"
  | "specialRemarks";

/**
 * A refund being corrected after it was sent back: its stored values, its stored documents (kept unless
 * unticked), and who submitted it (shown, not editable: it goes back to the same authority, same sign-in).
 */
export interface RefundEditData {
  refundId: string;
  submitter: { name: string; email: string; department: string; branch: string; recommendingAuthority: string };
  values: Record<ValueKey, string>;
  documents: { index: number; type: string; fileName: string }[];
}

export interface RefundFormProps {
  orgId: string;
  /** The organisation's REFUND document rules: which slots, how many files, which are required. */
  rules: DocumentRuleRow[];
  /** The organisation's largest single file, in MB. */
  maxFileMb: number;
  /** False on a copy of the app without file storage (localhost): files cannot be uploaded there. */
  uploadsReady: boolean;
  /** Today in India (YYYY-MM-DD): "From Date" may not be later. */
  today: string;
  /** A new refund: the signed-in person's own details and the organisation's lists. */
  create?: {
    submitter: { name: string; email: string; department: string; branch: string; authority: string };
    branches: string[];
    departments: string[];
    authorities: { id: string; name: string }[];
  };
  /** A correction of a refund that was sent back. */
  edit?: RefundEditData;
}

const OTHER_DEPARTMENT = "__other__";
const EXTENSION_CONTENT_TYPES: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
const contentTypeOf = (file: File) => EXTENSION_CONTENT_TYPES[file.name.toLowerCase().match(/\.(pdf|jpe?g|png)$/)?.[1] ?? ""];

async function cleanupPending(pathnames: string[]) {
  if (!pathnames.length) return;
  await fetch("/api/payment-desk/attachments/cleanup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pathnames }) }).catch(() => undefined);
}

type UploadedDocument = { type: string; fileName: string; blobPathname: string; blobUrl: string; sizeBytes: number };

/**
 * The Third Party Refund request form (the port of the original's RefundForm): six numbered sections, the same
 * fields, wording and checks. With `edit` the same form corrects a refund that was sent back and resubmits it
 * (same reference number). The files go straight to private storage; the server then saves the request.
 */
export function RefundForm({ orgId, rules, maxFileMb, uploadsReady, today, create, edit }: RefundFormProps) {
  const router = useRouter();
  const initial = (key: ValueKey) => edit?.values[key] ?? "";
  const slots = rules.filter((rule) => rule.maxCount > 0);
  const [keepDocuments, setKeepDocuments] = useState<boolean[]>(() => edit?.documents.map(() => true) ?? []);
  const [filesBySlot, setFilesBySlot] = useState<Record<string, File[]>>({});
  const startDepartment = create?.submitter.department ?? "";
  const [department, setDepartment] = useState(() => (startDepartment && create?.departments.includes(startDepartment) ? startDepartment : startDepartment ? OTHER_DEPARTMENT : ""));
  const [otherDepartment, setOtherDepartment] = useState(() => (startDepartment && !create?.departments.includes(startDepartment) ? startDepartment : ""));
  const [authorityText, setAuthorityText] = useState(create?.submitter.authority ?? "");
  const [basicAmount, setBasicAmount] = useState(edit ? String(Number(edit.values.basicAmount) || 0) : "0");
  const [gstAmount, setGstAmount] = useState(edit ? String(Number(edit.values.gstAmount) || 0) : "0");
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchedAuthority = create ? resolveAuthorityByName(create.authorities, authorityText) : null;
  const total = (Number(basicAmount || 0) + Number(gstAmount || 0)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function fail(message: string) {
    setError(message);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    if (!edit) data.set("submittedByDepartment", department === OTHER_DEPARTMENT ? otherDepartment.trim() : department);
    if (matchedAuthority) data.set("recommendingAuthorityId", matchedAuthority.id);
    const basic = Number(data.get("basicAmount")) || 0;
    const gst = Number(data.get("gstAmount")) || 0;
    if (basic + gst <= 0) return fail("Enter a Basic Amount or GST Amount greater than zero.");

    const chosen = slots.flatMap((rule) => (filesBySlot[rule.docType] ?? []).map((file) => ({ rule, file })));
    // Required documents: a new file, or (when correcting) a stored one of that type that is kept and not replaced.
    for (const rule of slots) {
      if (rule.minCount <= 0) continue;
      const added = (filesBySlot[rule.docType] ?? []).length;
      const kept = edit ? edit.documents.filter((document, at) => document.type === rule.docType && keepDocuments[at]).length : 0;
      if (added + kept < rule.minCount) return fail(`${refundDocumentLabel(rule.docType, rules)} is required.`);
    }
    if (chosen.length && !uploadsReady) return fail(BLOB_NOT_SET_MESSAGE);

    setSubmitting(true);
    const uploaded: UploadedDocument[] = [];
    try {
      setUploading(true);
      const batch = crypto.randomUUID();
      for (const { rule, file } of chosen) {
        const blob = await upload(pendingUploadPath(orgId, batch, `REFUND_${rule.docType}-${file.name}`), file, {
          access: "private",
          handleUploadUrl: "/api/payment-desk/attachments/upload",
          multipart: file.size > 4 * 1024 * 1024,
          contentType: contentTypeOf(file),
        });
        uploaded.push({ type: rule.docType, fileName: file.name, blobPathname: blob.pathname, blobUrl: blob.url, sizeBytes: file.size });
      }
      setUploading(false);
      data.set("documents", JSON.stringify(uploaded));
      if (edit) data.set("keepDocuments", JSON.stringify(keepDocuments.flatMap((keep, index) => (keep ? [edit.documents[index].index] : []))));
      const response = await fetch(edit ? `/api/payment-desk/refunds/${edit.refundId}/resubmit` : "/api/payment-desk/refunds", { method: "POST", body: data });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.id) throw new Error(payload?.error ?? "Could not submit the third party refund request.");
      router.push(`/payment-desk/refunds/${payload.id}/submitted${edit ? "?resubmitted=1" : ""}`);
    } catch (cause) {
      // Nothing was saved: the files this attempt uploaded are not needed.
      await cleanupPending(uploaded.map((document) => document.blobPathname));
      fail(cause instanceof Error ? cause.message : "Could not submit the third party refund request.");
      setUploading(false);
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-8" noValidate>
      {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
      {!uploadsReady ? <Notice tone="warn">{BLOB_NOT_SET_MESSAGE}</Notice> : null}

      {edit ? (
        <Section title="1. Submitter details">
          <dl className="grid gap-3 rounded-md border bg-muted/40 p-4 text-sm sm:grid-cols-2">
            {(
              [
                ["Your Name", edit.submitter.name],
                ["Your Email", edit.submitter.email],
                ["Your Department", edit.submitter.department],
                ["Your Branch", edit.submitter.branch],
                ["Recommending Authority", edit.submitter.recommendingAuthority],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium text-primary">{value || "-"}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">These stay as submitted, so the request goes back to the same recommending authority.</p>
        </Section>
      ) : create ? (
        <Section title="1. Submitter details">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Your Name" required htmlFor="refund-name">
              <TextBox id="refund-name" name="submittedByName" defaultValue={create.submitter.name} required maxLength={200} />
            </Field>
            <Field label="Your Email" required htmlFor="refund-email" help="Your sign-in email: the decision is emailed here.">
              <TextBox id="refund-email" name="submittedByEmail" type="email" defaultValue={create.submitter.email} readOnly required />
            </Field>
            <Field label="Your Department" required htmlFor="refund-department">
              {create.departments.length ? (
                <>
                  <SelectBox id="refund-department" required value={department} onChange={(event) => setDepartment(event.target.value)}>
                    <option value="" disabled>
                      Select your department
                    </option>
                    {create.departments.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                    <option value={OTHER_DEPARTMENT}>Others</option>
                  </SelectBox>
                  {department === OTHER_DEPARTMENT ? <TextBox placeholder="Enter your department" value={otherDepartment} onChange={(event) => setOtherDepartment(event.target.value)} required maxLength={100} /> : null}
                </>
              ) : (
                <TextBox id="refund-department" placeholder="Enter your department" value={otherDepartment} onChange={(event) => { setDepartment(OTHER_DEPARTMENT); setOtherDepartment(event.target.value); }} required maxLength={100} />
              )}
            </Field>
            {create.branches.length ? (
              <Field label="Your Branch" required htmlFor="refund-branch">
                <SelectBox id="refund-branch" name="branch" required defaultValue={create.branches.includes(create.submitter.branch) ? create.submitter.branch : ""}>
                  <option value="" disabled>
                    Select your branch
                  </option>
                  {create.branches.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </SelectBox>
              </Field>
            ) : null}
            <div className="sm:col-span-2">
              <Field label="Recommending Authority" required htmlFor="refund-authority" help="Type the authority name or select a suggestion.">
                <TextBox id="refund-authority" name="recommendingAuthority" list="refund-authorities" value={authorityText} onChange={(event) => setAuthorityText(event.target.value)} autoComplete="off" required maxLength={200} />
                <datalist id="refund-authorities">
                  {create.authorities.map((authority) => (
                    <option key={authority.id} value={authority.name} />
                  ))}
                </datalist>
              </Field>
            </div>
          </div>
        </Section>
      ) : null}

      <div className="border-t pt-6">
        <Section title="2. Payee details">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Payee / Company Name" required htmlFor="refund-payee">
                <TextBox id="refund-payee" name="payeeName" defaultValue={initial("payeeName")} required maxLength={2000} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Address" htmlFor="refund-address">
                <TextArea id="refund-address" name="payeeAddress" defaultValue={initial("payeeAddress")} rows={2} maxLength={2000} />
              </Field>
            </div>
            <Field label="Contact Person" htmlFor="refund-contact">
              <TextBox id="refund-contact" name="payeeContactPerson" defaultValue={initial("payeeContactPerson")} maxLength={200} />
            </Field>
            <Field label="Contact Phone" htmlFor="refund-phone">
              <TextBox id="refund-phone" name="payeeContactPhone" defaultValue={initial("payeeContactPhone")} type="tel" maxLength={30} />
            </Field>
            <Field label="E-mail ID" htmlFor="refund-payee-email">
              <TextBox id="refund-payee-email" name="payeeEmail" defaultValue={initial("payeeEmail")} type="email" maxLength={320} />
            </Field>
            <Field label="GSTIN" htmlFor="refund-gstin">
              <TextBox id="refund-gstin" name="payeeGstin" defaultValue={initial("payeeGstin")} maxLength={15} pattern="[0-9A-Za-z]{15}" title="15-character GSTIN" />
            </Field>
            <Field label="Udyam / MSME No." htmlFor="refund-udyam">
              <TextBox id="refund-udyam" name="payeeUdyamNumber" defaultValue={initial("payeeUdyamNumber")} maxLength={50} />
            </Field>
          </div>
        </Section>
      </div>

      <div className="border-t pt-6">
        <Section title="3. Third Party Refund details">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Basic Amount (Rs.)" required htmlFor="refund-basic">
              <TextBox id="refund-basic" name="basicAmount" type="number" min="0" step="0.01" value={basicAmount} onChange={(event) => setBasicAmount(event.target.value)} required />
            </Field>
            <Field label="GST Amount (Rs.)" required htmlFor="refund-gst">
              <TextBox id="refund-gst" name="gstAmount" type="number" min="0" step="0.01" value={gstAmount} onChange={(event) => setGstAmount(event.target.value)} required />
            </Field>
            <Field label="Nature of expenditure" required htmlFor="refund-nature">
              <TextArea id="refund-nature" name="natureOfExpenditure" defaultValue={initial("natureOfExpenditure")} rows={3} required maxLength={2000} />
            </Field>
            <Field label="From Date" required htmlFor="refund-from">
              <TextBox id="refund-from" name="fromDate" defaultValue={initial("fromDate")} type="date" max={today} required />
            </Field>
          </div>
          <p className="text-sm text-foreground">
            Total refund: <strong>₹{total}</strong>
          </p>
        </Section>
      </div>

      <div className="border-t pt-6">
        <Section title="4. Bank details (optional)">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Bank Name" htmlFor="refund-bank">
              <TextBox id="refund-bank" name="bankName" defaultValue={initial("bankName")} maxLength={200} />
            </Field>
            <Field label="Account Holder Name" htmlFor="refund-holder">
              <TextBox id="refund-holder" name="beneficiaryName" defaultValue={initial("beneficiaryName")} maxLength={200} />
            </Field>
            <Field label="Bank Account Number" htmlFor="refund-account">
              <TextBox id="refund-account" name="bankAccountNo" defaultValue={initial("bankAccountNo")} maxLength={50} />
            </Field>
            <Field label="IFSC Code" htmlFor="refund-ifsc">
              <TextBox id="refund-ifsc" name="bankIfsc" defaultValue={initial("bankIfsc")} maxLength={11} />
            </Field>
          </div>
        </Section>
      </div>

      <div className="border-t pt-6">
        <Section title="5. Enclosures and remarks (optional)">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Enclosures" htmlFor="refund-enclosures">
              <TextArea id="refund-enclosures" name="enclosures" defaultValue={initial("enclosures")} rows={2} maxLength={1000} />
            </Field>
            <Field label="Remarks" htmlFor="refund-remarks">
              <TextArea id="refund-remarks" name="specialRemarks" defaultValue={initial("specialRemarks")} rows={2} maxLength={4000} />
            </Field>
          </div>
        </Section>
      </div>

      <div className="border-t pt-6">
        <Section title="6. Documents">
          {edit && edit.documents.length ? (
            <fieldset className="rounded-md border p-4">
              <legend className="px-1 text-sm font-medium text-primary">Attached now (untick to remove)</legend>
              <ul className="flex flex-col gap-2 text-sm">
                {edit.documents.map((document, at) => (
                  <li key={`${document.type}-${document.index}`}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={keepDocuments[at] ?? true} onChange={(event) => setKeepDocuments((current) => current.map((keep, i) => (i === at ? event.target.checked : keep)))} />
                      <span className="text-muted-foreground">{refundDocumentLabel(document.type, rules)}:</span> <span className="font-medium text-primary">{document.fileName}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">A new Email copy or Cancelled cheque below replaces the one attached now. New Other documents are added.</p>
            </fieldset>
          ) : null}
          <div className="grid gap-5 sm:grid-cols-2">
            {slots.map((rule) => (
              <FileUploadSlot
                key={rule.docType}
                label={refundSlotLabel(rule.docType, rules)}
                required={rule.minCount > 0}
                allowImages
                multiple={rule.maxCount > 1}
                maxFiles={rule.maxCount}
                maxFileMb={maxFileMb}
                files={filesBySlot[rule.docType] ?? []}
                onChange={(files) => setFilesBySlot((current) => ({ ...current, [rule.docType]: files }))}
              />
            ))}
          </div>
        </Section>
      </div>

      <div className="flex justify-end border-t pt-6">
        <button type="submit" disabled={submitting} className="rounded-md bg-primary px-6 py-3 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
          {submitting ? (uploading ? "Uploading documents..." : "Submitting...") : edit ? "Resubmit Third Party Refund Request" : "Submit Third Party Refund Request"}
        </button>
      </div>
    </form>
  );
}
