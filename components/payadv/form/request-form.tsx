"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { upload } from "@/lib/storage/client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch, type FieldErrors } from "react-hook-form";
import { BLOB_NOT_SET_MESSAGE } from "@/lib/blob";
import { pendingUploadPath, type UploadedAttachment } from "@/lib/payadv/attachments/client-upload";
import { formModeOf, type RequestFormConfig } from "@/lib/payadv/form/config";
import { bankDetailsMismatch, INVOICE_AUTOFILL_PRIVACY_NOTE, invoiceBeneficiaryName } from "@/lib/payadv/invoice-autofill";
import { ATTACHMENT_SIZE_ERROR, readSubmitResponse } from "@/lib/payadv/form/submit-response";
import { buildFormData, buildSubmissionSummary, initialFormValues } from "@/lib/payadv/form/values";
import { resolveAutoFillEmail, resolveSourceFieldAutoFill, resolveStaffBranch, resolveStaffDepartment } from "@/lib/payadv/staff-autofill";
import { storeSubmissionSummary } from "@/lib/payadv/submission-summary";
import {
  buildPaymentAdviceSchema,
  calculateCashVoucherTotal,
  departmentOptionsWithOthers,
  maxExpensesFor,
  type PaymentAdviceFormInput,
  type PaymentAdviceFormValues,
} from "@/lib/payadv/validation/payment-advice";
import { ExpenseItemsField } from "./expense-items-field";
import { Field, Notice, Section, SelectBox, TextArea, TextBox } from "./field";
import { FileUploadSlot } from "./file-upload-slot";
import { RecommendingAuthorityField } from "./recommending-authority-field";
import { StaffNameTypeahead, type StaffSearchResult } from "./staff-name-typeahead";
import { VendorBankAccountFields } from "./vendor-bank-account-fields";
import { VendorRequestModal } from "./vendor-request-modal";
import { VendorRequestPanel, type MsmeDocumentType } from "./vendor-request-panel";
import { VendorTypeahead, type VendorSearchResult } from "./vendor-typeahead";

const EXTENSION_CONTENT_TYPES: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

function contentTypeOf(file: File): string | undefined {
  const extension = file.name.toLowerCase().match(/\.(pdf|jpe?g|png)$/)?.[1];
  return extension ? EXTENSION_CONTENT_TYPES[extension] : undefined;
}

async function cleanupPendingBlob(endpoint: string, ...pathnames: string[]) {
  if (pathnames.length === 0) return;
  await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pathnames }) }).catch(() => undefined);
}

export interface RequestFormProps {
  config: RequestFormConfig;
  /** A new request: the signed-in person's own details. A correction: everything on the saved request. */
  prefill?: Partial<PaymentAdviceFormInput>;
  /** Files already on the request, by document type (a correction). A new file for a type replaces them. */
  existingAttachments?: Partial<Record<string, string[]>>;
  /** The bill already on each expense row (a correction), by expense row id. */
  existingItemAttachments?: Record<string, string>;
}

/**
 * The request form of the Payment Desk: ONE component, as in the original, with three layouts (Payment Advice,
 * Cash Payment Voucher, Staff Reimbursement) fixed per page. Everything the original hard-coded for one organisation
 * (branches, departments, authorities, document slots, expense-row and file limits, the names) arrives in `config`.
 */
export function RequestForm({ config, prefill, existingAttachments, existingItemAttachments }: RequestFormProps) {
  const mode = formModeOf(config.requestType);
  const isReimbursement = mode === "reimbursement";
  const isCashVoucher = mode !== "payment-advice";
  const isCorrection = config.isResubmission;
  const { endpoints, today } = config;
  const maxFileMb = Math.max(1, Math.round(config.maxFileBytes / (1024 * 1024)));
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{ serialNo: string; cashVoucherNo: string | null; authorityName: string; id: string } | null>(null);

  // One list of picked files per document slot (Tax Invoice, Approval / Budget Letter, Other Documents ...).
  const [filesBySlot, setFilesBySlot] = useState<Record<string, File[]>>({});
  const setSlotFiles = (docType: string, files: File[]) => setFilesBySlot((current) => ({ ...current, [docType]: files }));
  // A Tax Invoice is uploaded to storage only when the person asks for it to be read; that same stored file is then
  // reused by the final submission, so the invoice is never uploaded twice.
  const [autoFillInvoiceUpload, setAutoFillInvoiceUpload] = useState<UploadedAttachment | null>(null);
  const [extractingInvoice, setExtractingInvoice] = useState(false);
  const [hasInvoiceAutoFill, setHasInvoiceAutoFill] = useState(false);
  const [invoiceAutoFillError, setInvoiceAutoFillError] = useState<string | null>(null);
  // The invoice's own printed bank details, kept only to compare with the vendor's saved account (see applyVendorBankAccount).
  const [invoiceExtractedBank, setInvoiceExtractedBank] = useState<{ bankAccountNo: string | null; bankIfsc: string | null } | null>(null);
  const [vendorRequestMsmeDocument, setVendorRequestMsmeDocument] = useState<File[]>([]);
  const [vendorRequestDocumentType, setVendorRequestDocumentType] = useState<MsmeDocumentType>("UDYAM_CERTIFICATE");
  const [vendorRequestMsmeEmailSentAt, setVendorRequestMsmeEmailSentAt] = useState<string | null>(null);
  const [vendorRequestMsmeEmailMessageId, setVendorRequestMsmeEmailMessageId] = useState<string | null>(null);
  // Only whether the "Request to add vendor" window is on screen; isNewVendorRequest (form state) is the persistent flag.
  const [vendorRequestModalOpen, setVendorRequestModalOpen] = useState(false);
  const [cashVoucherBillFiles, setCashVoucherBillFiles] = useState<Record<string, File[]>>({});
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const departmentOptions = useMemo(() => departmentOptionsWithOthers(config.departments), [config.departments]);
  const schema = useMemo(
    () => buildPaymentAdviceSchema({ branches: config.branches, departments: config.departments, limits: config.limits, today: config.today }),
    [config.branches, config.departments, config.limits, config.today],
  );

  const { register, handleSubmit, setValue, getValues, control, formState: { errors } } = useForm<PaymentAdviceFormInput, unknown, PaymentAdviceFormValues>({
    resolver: zodResolver(schema),
    // Form Date is system-controlled (today in India): a prefill can never override it.
    defaultValues: initialFormValues({ type: config.requestType, departments: config.departments, today, prefill, newKey: () => crypto.randomUUID() }),
  });

  const [matchedStaff, setMatchedStaff] = useState<StaffSearchResult | null>(null);
  // The match can fire again for the same person (on every keystroke once an exact name is typed): only an actual change of
  // person re-runs the fill/clear decisions.
  const lastMatchedStaffIdRef = useRef<string | null>(null);
  // What this logic itself last wrote into each field, so a stale fill can be told apart from a real manual edit or a
  // correction's prefill (which are never touched).
  const lastAutoFilledEmailRef = useRef<string | null>(null);
  const lastAutoFilledDepartmentRef = useRef<string | null>(null);
  const lastAutoFilledBranchRef = useRef<string | null>(null);
  const lastAutoFilledPayeeNameRef = useRef<string | null>(null);
  const lastAutoFilledPayeeEmailRef = useRef<string | null>(null);

  const paymentMode = useWatch({ control, name: "paymentMode" });
  const hasBankDetailsMismatch = useWatch({ control, name: "bankDetailsMismatch" }) ?? false;
  const payeeName = useWatch({ control, name: "payeeName" }) ?? "";
  const vendorId = useWatch({ control, name: "vendorId" });
  const isNewVendorRequest = useWatch({ control, name: "isNewVendorRequest" }) ?? false;
  const vendorRequestVendorEmail = useWatch({ control, name: "vendorRequestVendorEmail" }) ?? "";
  const vendorRequestMsmeStatus = useWatch({ control, name: "vendorRequestMsmeStatus" }) ?? "UNKNOWN";
  const submittedByName = useWatch({ control, name: "submittedByName" }) ?? "";
  const submittedByEmail = useWatch({ control, name: "submittedByEmail" }) ?? "";
  const submittedByDepartmentOption = useWatch({ control, name: "submittedByDepartmentOption" });
  const recommendingAuthorityId = useWatch({ control, name: "recommendingAuthorityId" }) ?? "";
  const watchedCashVoucherItems = useWatch({ control, name: "cashVoucherItems" });
  const cashVoucherItems = useMemo(() => watchedCashVoucherItems ?? [], [watchedCashVoucherItems]);
  const basicAmount = useWatch({ control, name: "basicAmount" });
  const gstAmount = useWatch({ control, name: "gstAmount" });

  const attachmentTotalBytes =
    Object.values(filesBySlot).flat().reduce((sum, file) => sum + file.size, 0) + Object.values(cashVoucherBillFiles).flat().reduce((sum, file) => sum + file.size, 0);

  // Cash Voucher and Reimbursement: the total is always the sum of the expense rows.
  useEffect(() => {
    if (paymentMode !== "CASH" && !isReimbursement) return;
    const completeItems = cashVoucherItems.filter((item) => Number.isFinite(item?.amount) && item.amount > 0);
    setValue("amount", calculateCashVoucherTotal(completeItems), { shouldValidate: false });
  }, [cashVoucherItems, isReimbursement, paymentMode, setValue]);

  // Payment Advice: Total (Rs.) is always Basic Amount + GST Amount, read-only, live.
  const neftTotal = (Number.isFinite(basicAmount) ? Number(basicAmount) : 0) + (Number.isFinite(gstAmount) ? Number(gstAmount) : 0);
  useEffect(() => {
    if (isReimbursement || paymentMode !== "NEFT") return;
    setValue("amount", Math.round(neftTotal * 100) / 100, { shouldValidate: false });
  }, [isReimbursement, paymentMode, neftTotal, setValue]);

  // Cash Voucher and Reimbursement: the payee IS the submitter (the person is paid back), so Payee Name and Email follow
  // Your Name and Your Email, under the same "only react to a change of the source, never fight the person" rule.
  useEffect(() => {
    if (!isCashVoucher) return;
    const action = resolveSourceFieldAutoFill(submittedByName, getValues("payeeName") ?? "", lastAutoFilledPayeeNameRef.current);
    if (action.type === "fill") {
      setValue("payeeName", action.value);
      lastAutoFilledPayeeNameRef.current = action.value;
    } else if (action.type === "clear") {
      setValue("payeeName", "");
      lastAutoFilledPayeeNameRef.current = null;
    }
  }, [isCashVoucher, submittedByName, getValues, setValue]);

  useEffect(() => {
    if (!isCashVoucher) return;
    const action = resolveSourceFieldAutoFill(submittedByEmail, getValues("payeeEmail") ?? "", lastAutoFilledPayeeEmailRef.current);
    if (action.type === "fill") {
      setValue("payeeEmail", action.value);
      lastAutoFilledPayeeEmailRef.current = action.value;
    } else if (action.type === "clear") {
      setValue("payeeEmail", "");
      lastAutoFilledPayeeEmailRef.current = null;
    }
  }, [isCashVoucher, submittedByEmail, getValues, setValue]);

  // A stale fill from a previous match is replaced or cleared when the match changes to someone new; a real manual edit (or
  // a correction's prefill) is never touched.
  function handleStaffMatch(staff: StaffSearchResult | null) {
    setMatchedStaff(staff);

    const staffId = staff?.id ?? null;
    if (staffId === lastMatchedStaffIdRef.current) return;
    lastMatchedStaffIdRef.current = staffId;

    const action = resolveAutoFillEmail(staff, getValues("submittedByEmail") ?? "", lastAutoFilledEmailRef.current);
    if (action.type === "fill") {
      setValue("submittedByEmail", action.email);
      lastAutoFilledEmailRef.current = action.email;
    } else if (action.type === "clear") {
      setValue("submittedByEmail", "");
      lastAutoFilledEmailRef.current = null;
    }

    const departmentSelection = resolveStaffDepartment(staff?.department ?? null, config.departments);
    const department = departmentSelection?.submittedByDepartment ?? "";
    const departmentAction = resolveSourceFieldAutoFill(department, getValues("submittedByDepartment") ?? "", lastAutoFilledDepartmentRef.current);
    if (departmentAction.type === "fill" && departmentSelection) {
      setValue("submittedByDepartmentOption", departmentSelection.option);
      setValue("submittedByDepartment", departmentSelection.submittedByDepartment);
      lastAutoFilledDepartmentRef.current = department;
    } else if (departmentAction.type === "clear") {
      setValue("submittedByDepartmentOption", "" as PaymentAdviceFormInput["submittedByDepartmentOption"]);
      setValue("submittedByDepartment", "");
      lastAutoFilledDepartmentRef.current = null;
    }

    const branch = resolveStaffBranch(staff?.branch ?? null, config.branches) ?? "";
    const branchAction = resolveSourceFieldAutoFill(branch, getValues("branch") ?? "", lastAutoFilledBranchRef.current);
    if (branchAction.type === "fill") {
      setValue("branch", branch);
      lastAutoFilledBranchRef.current = branch;
    } else if (branchAction.type === "clear") {
      setValue("branch", "");
      lastAutoFilledBranchRef.current = null;
    }
  }

  function applyVendor(vendor: VendorSearchResult) {
    setValue("vendorId", vendor.id);
    setValue("payeeName", vendor.companyName);
    if (vendor.address) setValue("payeeAddress", vendor.address);
    if (vendor.contactPerson) setValue("payeeContactPerson", vendor.contactPerson);
    if (vendor.contactPhone) setValue("payeeContactPhone", vendor.contactPhone);
    if (vendor.email) setValue("payeeEmail", vendor.email);
    if (vendor.gstin) setValue("payeeGstin", vendor.gstin);
    if (vendor.udyamNumber) setValue("payeeUdyamNumber", vendor.udyamNumber);
  }

  const uploadsReady = config.uploadsConfigured;
  const invoiceUrl = endpoints.invoiceAutofill;
  const taxInvoice = filesBySlot.TAX_INVOICE ?? [];

  async function uploadFile(file: File, docType: string, batchId: string) {
    return upload(pendingUploadPath(config.orgId, batchId, `${docType}-${file.name}`), file, {
      access: "private",
      handleUploadUrl: endpoints.upload,
      multipart: file.size > 4 * 1024 * 1024,
      contentType: contentTypeOf(file),
    });
  }

  function handleSlotChange(docType: string, files: File[]) {
    if (docType !== "TAX_INVOICE") {
      setSlotFiles(docType, files);
      return;
    }
    const priorUpload = autoFillInvoiceUpload;
    setSlotFiles("TAX_INVOICE", files);
    setAutoFillInvoiceUpload(null);
    setHasInvoiceAutoFill(false);
    setInvoiceAutoFillError(null);
    setInvoiceExtractedBank(null);
    setValue("bankDetailsMismatch", false);
    if (priorUpload) void cleanupPendingBlob(endpoints.cleanup, priorUpload.blobPathname);
  }

  async function tryInvoiceAutoFill() {
    const file = taxInvoice[0];
    if (!file || isCashVoucher || !invoiceUrl) return;

    setExtractingInvoice(true);
    setInvoiceAutoFillError(null);
    try {
      let uploaded = autoFillInvoiceUpload;
      if (!uploaded) {
        let blob: Awaited<ReturnType<typeof upload>>;
        try {
          blob = await uploadFile(file, "TAX_INVOICE", crypto.randomUUID());
        } catch {
          throw new Error("The tax invoice could not be uploaded for reading. Please try again, or fill the form manually.");
        }
        uploaded = { docType: "TAX_INVOICE", fileName: file.name, blobPathname: blob.pathname, blobUrl: blob.url, sizeBytes: file.size };
        setAutoFillInvoiceUpload(uploaded);
      }

      const response = await fetch(invoiceUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pathname: uploaded.blobPathname }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error ?? "Invoice reading is temporarily unavailable. You can continue by filling the form manually.");
      const autoFill = payload?.autoFill;
      if (!autoFill) throw new Error(payload?.error ?? "We couldn't read any details from this file. Try a clearer PDF or image, or fill the form manually.");

      let changed = false;
      if (autoFill.billNo) {
        setValue("billNo", autoFill.billNo, { shouldValidate: true });
        changed = true;
      }
      if (autoFill.billDate) {
        setValue("billDate", autoFill.billDate, { shouldValidate: true });
        changed = true;
      }
      if (typeof autoFill.basicAmount === "number") {
        setValue("basicAmount", autoFill.basicAmount, { shouldValidate: true });
        changed = true;
      }
      if (typeof autoFill.gstAmount === "number") {
        setValue("gstAmount", autoFill.gstAmount, { shouldValidate: true });
        changed = true;
      }
      // The server returns a vendor only after a strict match against the organisation's active vendors; the raw invoice
      // text never creates or selects a vendor.
      if (autoFill.vendor) {
        applyVendor(autoFill.vendor as VendorSearchResult);
        changed = true;
      }
      // The invoice's printed bank details are a fallback starting point, as plain editable text. If the matched vendor turns
      // out to have exactly one saved account, that record overwrites them a moment later (see applyVendorBankAccount).
      if (autoFill.bankAccountNo || autoFill.bankIfsc) {
        if (autoFill.bankAccountNo) setValue("bankAccountNo", autoFill.bankAccountNo, { shouldValidate: true });
        if (autoFill.bankIfsc) setValue("bankIfsc", autoFill.bankIfsc, { shouldValidate: true });
        const beneficiaryName = invoiceBeneficiaryName(autoFill, getValues("beneficiaryName"));
        if (beneficiaryName) setValue("beneficiaryName", beneficiaryName, { shouldValidate: true });
        setInvoiceExtractedBank({ bankAccountNo: autoFill.bankAccountNo ?? null, bankIfsc: autoFill.bankIfsc ?? null });
        changed = true;
      }
      if (autoFill.bankName) {
        setValue("bankName", autoFill.bankName, { shouldValidate: true });
        changed = true;
      }
      if (changed) setHasInvoiceAutoFill(true);
      else setInvoiceAutoFillError("No invoice details could be identified. Try a clearer PDF or image, or fill the form manually.");
    } catch (error) {
      setInvoiceAutoFillError(error instanceof Error ? error.message : "Invoice auto-fill is unavailable. Please fill the form manually.");
    } finally {
      setExtractingInvoice(false);
    }
  }

  // A saved account was applied (the only one, or the one the person chose), or `null` for "None of these". The saved record
  // always wins for what is stored; if it contradicts what the invoice printed, that is flagged for Finance.
  function applyVendorBankAccount(account: { bankAccountNo: string; bankIfsc: string; beneficiaryName: string; bankName: string | null } | null) {
    setValue("bankAccountNo", account?.bankAccountNo ?? "");
    setValue("bankIfsc", account?.bankIfsc ?? "");
    setValue("beneficiaryName", account?.beneficiaryName ?? "");
    setValue("bankName", account?.bankName ?? "");
    setValue("bankDetailsMismatch", account && invoiceExtractedBank ? bankDetailsMismatch(account, invoiceExtractedBank) : false);
  }

  async function onSubmit(values: PaymentAdviceFormValues) {
    setSubmitError(null);

    // Every document slot the organisation made mandatory needs a file (or, in a correction, the file already on the request);
    // and every expense row needs its own bill.
    const missingSlot = config.slots.find((slot) => slot.required && (filesBySlot[slot.docType]?.length ?? 0) === 0 && (existingAttachments?.[slot.docType]?.length ?? 0) === 0);
    const usesRows = values.paymentMode === "CASH" || values.isReimbursement;
    const missingCashBill = usesRows
      ? values.cashVoucherItems.find((item) => (cashVoucherBillFiles[item.clientKey]?.length ?? 0) !== 1 && !existingItemAttachments?.[item.id ?? item.clientKey])
      : undefined;
    if (missingSlot || missingCashBill) {
      const message = missingCashBill
        ? "Attach one Bill/Supplementary Document for every Cash Voucher expense."
        : `${missingSlot!.docType === "TAX_INVOICE" ? "Tax Invoice / Supplementary Document" : missingSlot!.label} is a mandatory attachment.`;
      setAttachmentError(message);
      // Also shown at the top: the submit button is far below the Documents section.
      setSubmitError(message);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setAttachmentError(null);
    if (!uploadsReady && (Object.values(filesBySlot).some((files) => files.length) || Object.values(cashVoucherBillFiles).some((files) => files.length) || vendorRequestMsmeDocument.length)) {
      setSubmitError(BLOB_NOT_SET_MESSAGE);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setSubmitting(true);
    const uploadedAttachments: UploadedAttachment[] = [];
    let vendorRequestMsmeBlob: { blobPathname: string } | null = null;
    const extra: Record<string, string> = {};
    try {
      setUploadingAttachments(true);
      const uploadBatchId = crypto.randomUUID();
      for (const slot of config.slots) {
        for (const file of filesBySlot[slot.docType] ?? []) {
          if (slot.docType === "TAX_INVOICE" && autoFillInvoiceUpload) {
            uploadedAttachments.push(autoFillInvoiceUpload);
            continue;
          }
          const blob = await uploadFile(file, slot.docType, uploadBatchId);
          uploadedAttachments.push({ docType: slot.docType, fileName: file.name, blobPathname: blob.pathname, blobUrl: blob.url, sizeBytes: file.size });
        }
      }
      if (usesRows) {
        for (const item of values.cashVoucherItems) {
          const file = cashVoucherBillFiles[item.clientKey]?.[0];
          if (!file) continue;
          const blob = await uploadFile(file, "CASH_VOUCHER_BILL", uploadBatchId);
          uploadedAttachments.push({ docType: "CASH_VOUCHER_BILL", cashVoucherItemKey: item.clientKey, fileName: file.name, blobPathname: blob.pathname, blobUrl: blob.url, sizeBytes: file.size });
        }
      }
      // The vendor request's optional MSME document belongs to the vendor request, not to this request's own document set.
      if (values.isNewVendorRequest && vendorRequestMsmeDocument.length === 1) {
        const file = vendorRequestMsmeDocument[0];
        const blob = await uploadFile(file, "VENDOR_REQUEST_MSME", uploadBatchId);
        vendorRequestMsmeBlob = { blobPathname: blob.pathname };
        extra.vendorRequestMsmeDocumentUrl = blob.url;
        extra.vendorRequestMsmeDocumentPathname = blob.pathname;
        extra.vendorRequestMsmeDocumentFileName = file.name;
        extra.vendorRequestMsmeDocumentSizeBytes = String(file.size);
        extra.vendorRequestMsmeDocumentType = vendorRequestDocumentType;
      }
      if (values.isNewVendorRequest && vendorRequestMsmeEmailSentAt) {
        extra.vendorRequestMsmeEmailSentAt = vendorRequestMsmeEmailSentAt;
        if (vendorRequestMsmeEmailMessageId) extra.vendorRequestMsmeEmailMessageId = vendorRequestMsmeEmailMessageId;
      }
      setUploadingAttachments(false);

      const formData = buildFormData(values, uploadedAttachments);
      for (const [key, value] of Object.entries(extra)) formData.append(key, value);

      const res = await fetch(endpoints.submit, { method: "POST", body: formData });
      const { data, sizeError } = await readSubmitResponse(res);
      if (!res.ok) {
        await cleanupPendingBlob(endpoints.cleanup, ...uploadedAttachments.map((a) => a.blobPathname), ...(vendorRequestMsmeBlob ? [vendorRequestMsmeBlob.blobPathname] : []));
        setSubmitError(sizeError ? ATTACHMENT_SIZE_ERROR : (data.error ?? "Something went wrong while submitting. Please try again."));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const response = { id: data.id!, serialNo: data.serialNo!, cashVoucherNo: data.cashVoucherNo ?? null, authorityToken: data.authorityToken!, authorityName: data.authorityName! };
      if (config.afterSubmit.kind === "redirect") {
        storeSubmissionSummary(config.orgId, buildSubmissionSummary({ requestType: config.requestType, values, response }));
        router.push(config.afterSubmit.pathTemplate.replace("{id}", encodeURIComponent(response.id)));
      } else {
        setCompleted({ serialNo: response.serialNo, cashVoucherNo: response.cashVoucherNo, authorityName: response.authorityName, id: response.id });
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      await cleanupPendingBlob(endpoints.cleanup, ...uploadedAttachments.map((a) => a.blobPathname), ...(vendorRequestMsmeBlob ? [vendorRequestMsmeBlob.blobPathname] : []));
      const message = error instanceof Error ? error.message : "";
      setSubmitError(/too large|size|413|maximum/i.test(message) ? ATTACHMENT_SIZE_ERROR : "Could not upload or submit your documents. Please check your connection and try again.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setUploadingAttachments(false);
      setSubmitting(false);
    }
  }

  function onInvalid(formErrors: FieldErrors<PaymentAdviceFormInput>) {
    // The vendor's name, address, GSTIN and email live inside the "Request to add vendor" window, so when any of them fails the
    // check the window is reopened (otherwise the error would be set where nobody can see it). A raw-value check is included
    // because the schema's cross-field rules are skipped while an unrelated required choice (branch, department) is still unset.
    if (
      isNewVendorRequest &&
      (formErrors.payeeName || formErrors.payeeAddress || formErrors.payeeGstin || formErrors.vendorRequestVendorEmail || !getValues("payeeName")?.trim() || !getValues("payeeAddress")?.trim() || !getValues("vendorRequestVendorEmail")?.trim())
    ) {
      setVendorRequestModalOpen(true);
    }
    setSubmitError("Please complete the highlighted required fields, then submit again.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startNewVendorRequest() {
    setValue("isNewVendorRequest", true, { shouldValidate: true });
    setValue("vendorId", undefined);
    setValue("payeeName", "");
    setValue("payeeAddress", "");
    setValue("payeeEmail", "");
    setVendorRequestModalOpen(true);
  }

  // Discards the vendor request in progress and returns to the normal vendor search.
  function cancelNewVendorRequest() {
    setValue("isNewVendorRequest", false);
    setValue("vendorRequestVendorEmail", "");
    setValue("payeeEmail", "");
    setVendorRequestMsmeEmailSentAt(null);
    setVendorRequestMsmeEmailMessageId(null);
    setVendorRequestModalOpen(false);
  }

  if (completed) {
    const number = config.requestType !== "PAYMENT_ADVICE" && completed.cashVoucherNo ? completed.cashVoucherNo : completed.serialNo;
    const openPath = config.afterSubmit.kind === "inline" ? config.afterSubmit.openPathTemplate.replace("{id}", encodeURIComponent(completed.id)) : null;
    return (
      <div className="flex flex-col gap-3 rounded-md border border-success/30 bg-success/10 p-6">
        <h2 className="text-xl font-semibold text-primary">Resubmitted</h2>
        <p className="text-sm text-foreground">
          Your {config.title} <span className="font-semibold">{number}</span> has been corrected and sent to {completed.authorityName} for recommendation again. You will get an email when it moves on.
        </p>
        {openPath ? (
          <a href={openPath} className="w-fit text-sm font-medium text-primary underline hover:no-underline">
            Sign in to follow it
          </a>
        ) : null}
      </div>
    );
  }

  // Section numbers follow what is on screen (the original numbered each layout by hand: Payment Advice 1-6, Cash Voucher 1-4,
  // Reimbursement 1-4, or 1-5 when paid Online).
  const showPayee = !isCashVoucher;
  const showBank = !isCashVoucher || (isReimbursement && paymentMode === "NEFT");
  let sectionNo = 1;
  const nSubmitter = sectionNo++;
  const nPayee = showPayee ? sectionNo++ : 0;
  const nBill = sectionNo++;
  const nBank = showBank ? sectionNo++ : 0;
  const nEnclosures = sectionNo++;
  const nDocuments = sectionNo++;

  const taxInvoiceSlot = config.slots.find((slot) => slot.docType === "TAX_INVOICE");
  const showInvoicePanel = !isCashVoucher && !!taxInvoiceSlot;
  const submitText = submitting ? (uploadingAttachments ? "Uploading attachments…" : "Submitting…") : isCorrection ? "Resubmit" : config.submitLabel;

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="flex flex-col gap-10" noValidate>
      {submitError ? <Notice tone="error">{submitError}</Notice> : null}
      {!uploadsReady ? <Notice tone="warn">{BLOB_NOT_SET_MESSAGE}</Notice> : null}

      {showInvoicePanel ? (
        invoiceUrl ? (
          <div className="rounded-md border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-primary">
            <p className="font-medium">Try filling automatically from Tax Invoice</p>
            <p className="mt-1 text-xs text-primary/70">
              Upload it below and we can auto-fill Bill No., amounts, and vendor/bank details from it - saving you from typing them in by hand. This is also your required Tax Invoice document; no need to
              attach it again further down.
            </p>
            <p className="mt-1 text-xs text-primary/70">{INVOICE_AUTOFILL_PRIVACY_NOTE}</p>
            <div className="mt-3">
              <FileUploadSlot
                label="Tax Invoice"
                required={taxInvoiceSlot!.required}
                allowImages
                maxFiles={taxInvoiceSlot!.maxFiles}
                maxFileMb={maxFileMb}
                files={taxInvoice}
                onChange={(files) => handleSlotChange("TAX_INVOICE", files)}
                existingFileNames={existingAttachments?.TAX_INVOICE}
              />
            </div>
            {taxInvoice.length === 1 ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-primary/10 pt-3">
                <p>Ready to read this invoice?</p>
                <button
                  type="button"
                  onClick={tryInvoiceAutoFill}
                  disabled={extractingInvoice}
                  className="rounded-md border border-primary bg-card px-3 py-1.5 font-medium hover:bg-primary/5 disabled:cursor-wait disabled:opacity-60"
                >
                  {extractingInvoice ? "Reading invoice…" : "Try Auto-Fill"}
                </button>
              </div>
            ) : null}
            {invoiceAutoFillError ? (
              <p role="alert" className="mt-3 rounded-md border border-destructive/30 bg-card px-3 py-2 text-sm text-destructive">
                {invoiceAutoFillError}
              </p>
            ) : null}
          </div>
        ) : null
      ) : null}

      {hasInvoiceAutoFill ? <Notice tone="success">These fields were auto-filled from your invoice - please verify they&apos;re correct before submitting.</Notice> : null}

      {hasBankDetailsMismatch ? (
        <Notice tone="error">
          The bank details on file for this vendor don&apos;t match what&apos;s printed on your invoice. We&apos;ve used the details on file below - please confirm with the vendor before submitting if their
          bank has changed. This will be flagged for Finance to review.
        </Notice>
      ) : null}

      <Section title={`${nSubmitter}. Submitter details`}>
        {!isCorrection && prefill?.submittedByEmail ? (
          <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-primary">
            Filled in for you from your sign-in and your earlier submissions. Please check it and change anything that is different this time.
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Field label="Your Name" required htmlFor="submittedByName" error={errors.submittedByName?.message} help="Start typing - if you're in the staff list, we'll pick this up automatically.">
            <StaffNameTypeahead
              id="submittedByName"
              value={submittedByName}
              onChange={(v) => setValue("submittedByName", v)}
              onMatch={handleStaffMatch}
              hasError={!!errors.submittedByName}
              searchUrl={endpoints.staffSearch}
            />
          </Field>
          <Field label="Your Email" required error={errors.submittedByEmail?.message}>
            <TextBox type="email" hasError={!!errors.submittedByEmail} {...register("submittedByEmail")} />
          </Field>
          <Field label="Your Department" required error={errors.submittedByDepartmentOption?.message ?? errors.submittedByDepartment?.message}>
            <div className="flex flex-col gap-3">
              <SelectBox
                hasError={!!errors.submittedByDepartmentOption}
                {...register("submittedByDepartmentOption", {
                  onChange: (event) => {
                    const next = event.target.value as PaymentAdviceFormInput["submittedByDepartmentOption"];
                    setValue("submittedByDepartment", next === "OTHERS" ? "" : next, { shouldValidate: true });
                  },
                })}
              >
                <option value="">Select your department</option>
                {departmentOptions.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
              </SelectBox>
              {submittedByDepartmentOption === "OTHERS" ? (
                <TextBox aria-label="Other department" placeholder="Enter your department" hasError={!!errors.submittedByDepartment} {...register("submittedByDepartment")} />
              ) : (
                <input type="hidden" {...register("submittedByDepartment")} />
              )}
            </div>
          </Field>
          <Field label="Your Branch" required={config.branches.length > 0} error={errors.branch?.message}>
            <SelectBox hasError={!!errors.branch} {...register("branch")}>
              <option value="">Select your branch</option>
              {config.branches.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </SelectBox>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Recommending Authority" required error={errors.recommendingAuthorityId?.message}>
              <RecommendingAuthorityField
                matchedStaff={matchedStaff}
                allAuthorities={config.authorities}
                value={recommendingAuthorityId}
                onChange={(id) => setValue("recommendingAuthorityId", id, { shouldValidate: true })}
                hasError={!!errors.recommendingAuthorityId}
              />
            </Field>
          </div>
        </div>
      </Section>

      {showPayee ? (
        <Section title={`${nPayee}. Payee details`}>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field
                label={isNewVendorRequest ? "Vendor Name (new vendor request)" : "Payee / Company Name"}
                required
                htmlFor="payeeName"
                error={errors.payeeName?.message}
                help={isNewVendorRequest ? "This vendor isn't in our list yet - Finance will review this request alongside your submission." : "Search for an existing payee and select them from the list."}
              >
                {isNewVendorRequest ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2">
                    <span className="truncate text-sm font-medium text-primary">{payeeName.trim() || "New vendor"} — pending approval</span>
                    <button type="button" onClick={() => setVendorRequestModalOpen(true)} className="shrink-0 text-sm font-medium text-primary underline hover:no-underline">
                      Edit
                    </button>
                  </div>
                ) : (
                  <VendorTypeahead
                    id="payeeName"
                    value={payeeName}
                    onChange={(v) => setValue("payeeName", v)}
                    onSelectVendor={applyVendor}
                    onClearVendor={() => setValue("vendorId", undefined)}
                    hasError={!!errors.payeeName}
                    searchUrl={endpoints.vendorSearch}
                  />
                )}
              </Field>
              {!isNewVendorRequest ? (
                <button
                  type="button"
                  onClick={startNewVendorRequest}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md border-2 border-primary bg-card px-4 py-1.5 text-sm font-bold text-primary hover:bg-primary/5"
                >
                  Can&apos;t find your vendor? Request to add them.
                </button>
              ) : null}
            </div>
            {!isNewVendorRequest ? (
              <div className="sm:col-span-2">
                <Field label="Address" required error={errors.payeeAddress?.message}>
                  <TextArea rows={2} hasError={!!errors.payeeAddress} {...register("payeeAddress")} />
                </Field>
              </div>
            ) : null}
            <Field label="Contact Person" error={errors.payeeContactPerson?.message}>
              <TextBox hasError={!!errors.payeeContactPerson} {...register("payeeContactPerson")} />
            </Field>
            <Field label="Contact Phone" error={errors.payeeContactPhone?.message}>
              <TextBox placeholder="10 digits, optionally +91" hasError={!!errors.payeeContactPhone} {...register("payeeContactPhone")} />
            </Field>
            <Field label="E-mail ID" error={errors.payeeEmail?.message} help={isNewVendorRequest ? "Same as the Vendor Email entered in the vendor request." : undefined}>
              {isNewVendorRequest ? (
                <TextBox type="email" readOnly disabled value={vendorRequestVendorEmail} className="bg-muted" />
              ) : (
                <TextBox type="email" hasError={!!errors.payeeEmail} {...register("payeeEmail")} />
              )}
            </Field>
            {!isNewVendorRequest ? (
              <Field label="GSTIN" error={errors.payeeGstin?.message}>
                <TextBox placeholder="15-character GSTIN" hasError={!!errors.payeeGstin} {...register("payeeGstin")} />
              </Field>
            ) : null}
            <Field label="Udyam / MSME No." error={errors.payeeUdyamNumber?.message}>
              <TextBox hasError={!!errors.payeeUdyamNumber} {...register("payeeUdyamNumber")} />
            </Field>
          </div>

          {isNewVendorRequest && vendorRequestModalOpen ? (
            <VendorRequestModal
              onClose={cancelNewVendorRequest}
              onDone={() => setVendorRequestModalOpen(false)}
              payeeNameRegister={register("payeeName")}
              payeeNameError={errors.payeeName?.message}
              payeeAddressRegister={register("payeeAddress")}
              payeeAddressError={errors.payeeAddress?.message}
              payeeGstinRegister={register("payeeGstin")}
              payeeGstinError={errors.payeeGstin?.message}
            >
              <VendorRequestPanel
                payeeName={payeeName}
                submittedByName={submittedByName}
                submittedByEmail={submittedByEmail}
                vendorEmail={vendorRequestVendorEmail}
                onVendorEmailChange={(v) => {
                  setValue("vendorRequestVendorEmail", v, { shouldValidate: true });
                  // The same value as the E-mail ID of the Payee details for a new vendor: asked once, synced here.
                  setValue("payeeEmail", v);
                  setVendorRequestMsmeEmailSentAt(null);
                  setVendorRequestMsmeEmailMessageId(null);
                }}
                vendorEmailError={errors.vendorRequestVendorEmail?.message}
                msmeStatus={vendorRequestMsmeStatus}
                onMsmeStatusChange={(v) => setValue("vendorRequestMsmeStatus", v as "MICRO" | "SMALL" | "MEDIUM" | "NOT_REGISTERED" | "UNKNOWN")}
                msmeDocument={vendorRequestMsmeDocument}
                onMsmeDocumentChange={setVendorRequestMsmeDocument}
                documentType={vendorRequestDocumentType}
                onDocumentTypeChange={setVendorRequestDocumentType}
                msmeEmailSentAt={vendorRequestMsmeEmailSentAt}
                onEmailSent={(sentAt, messageId) => {
                  setVendorRequestMsmeEmailSentAt(sentAt);
                  setVendorRequestMsmeEmailMessageId(messageId);
                }}
                msme={config.msme}
                today={today}
                msmeEmailUrl={endpoints.msmeEmail}
                maxFileMb={maxFileMb}
              />
            </VendorRequestModal>
          ) : null}
        </Section>
      ) : null}

      <Section title={`${nBill}. Bill & reference`}>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {!isCashVoucher ? (
            <>
              <Field label="Bill No." required error={errors.billNo?.message}>
                <TextBox hasError={!!errors.billNo} {...register("billNo")} />
              </Field>
              <Field label="Bill Date" required error={errors.billDate?.message}>
                <TextBox type="date" max={today} hasError={!!errors.billDate} {...register("billDate")} />
              </Field>
              <Field label="P.O. No." error={errors.poNumber?.message}>
                <TextBox hasError={!!errors.poNumber} {...register("poNumber")} />
              </Field>
              <Field label="P.O. Date" error={errors.poDate?.message}>
                <TextBox type="date" hasError={!!errors.poDate} {...register("poDate")} />
              </Field>
              <Field label="Delivery Challan No." error={errors.deliveryChallanNo?.message}>
                <TextBox hasError={!!errors.deliveryChallanNo} {...register("deliveryChallanNo")} />
              </Field>
              <Field label="Delivery Challan Date" error={errors.deliveryChallanDate?.message}>
                <TextBox type="date" hasError={!!errors.deliveryChallanDate} {...register("deliveryChallanDate")} />
              </Field>
            </>
          ) : null}
          {isReimbursement ? (
            <div className="sm:col-span-2">
              <Field label="Payment Mode" required error={errors.paymentMode?.message}>
                <div className="flex gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" checked={paymentMode === "CASH"} disabled={isCorrection} onChange={() => setValue("paymentMode", "CASH", { shouldValidate: true })} />
                    Cash
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" checked={paymentMode === "NEFT"} disabled={isCorrection} onChange={() => setValue("paymentMode", "NEFT", { shouldValidate: true })} />
                    Online
                  </label>
                </div>
              </Field>
            </div>
          ) : null}
          {!isReimbursement && paymentMode === "NEFT" ? (
            <>
              <Field label="Basic Amount (Rs.) (*Subject to TDS)" required error={errors.basicAmount?.message}>
                <TextBox type="number" step="0.01" min="0.01" hasError={!!errors.basicAmount} {...register("basicAmount", { valueAsNumber: true })} />
              </Field>
              <Field label="GST Amount (Rs.)" required error={errors.gstAmount?.message} help="Enter 0 if GST is not applicable">
                <TextBox type="number" step="0.01" min="0" hasError={!!errors.gstAmount} {...register("gstAmount", { valueAsNumber: true })} />
              </Field>
              <Field label="Total (Rs.)" error={errors.amount?.message}>
                <TextBox type="text" readOnly disabled value={neftTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })} className="bg-muted" />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Nature of Expenditure" required error={errors.natureOfExpenditure?.message}>
                  <TextArea rows={3} hasError={!!errors.natureOfExpenditure} {...register("natureOfExpenditure")} />
                </Field>
              </div>
            </>
          ) : null}
          {paymentMode === "CASH" || isReimbursement ? (
            <ExpenseItemsField
              register={register}
              control={control}
              errors={errors}
              maxBillDate={today}
              maxExpenses={maxExpensesFor(isReimbursement, config.limits)}
              maxFileMb={maxFileMb}
              filesByItem={cashVoucherBillFiles}
              existingFileNames={existingItemAttachments}
              onFilesChange={(clientKey, files) => setCashVoucherBillFiles((current) => ({ ...current, [clientKey]: files }))}
              onItemRemoved={(clientKey) =>
                setCashVoucherBillFiles((current) => {
                  const next = { ...current };
                  delete next[clientKey];
                  return next;
                })
              }
            />
          ) : null}
          <Field label="Form Date" required error={errors.formDate?.message} help="Automatically set to today.">
            <input type="hidden" {...register("formDate")} />
            <TextBox type="date" value={today} readOnly aria-readonly="true" tabIndex={-1} />
          </Field>
        </div>
      </Section>

      {showBank ? (
        <Section title={`${nBank}. Bank details`}>
          <div className="flex flex-col gap-6">
            {paymentMode === "NEFT" ? (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                {!isReimbursement ? <VendorBankAccountFields vendorId={vendorId} submitterEmail={submittedByEmail} accountsUrl={endpoints.bankAccounts} onApply={applyVendorBankAccount} /> : null}
                <Field label="Bank A/c No." required={!isReimbursement} error={errors.bankAccountNo?.message}>
                  <TextBox hasError={!!errors.bankAccountNo} {...register("bankAccountNo")} />
                </Field>
                <Field label="IFSC Code" required={!isReimbursement} error={errors.bankIfsc?.message}>
                  <TextBox placeholder="e.g. HDFC0001234" hasError={!!errors.bankIfsc} {...register("bankIfsc")} />
                </Field>
                <Field label="Beneficiary Name" required={!isReimbursement} error={errors.beneficiaryName?.message}>
                  <TextBox hasError={!!errors.beneficiaryName} {...register("beneficiaryName")} />
                </Field>
                <Field label="Bank Name" required={!isReimbursement} error={errors.bankName?.message}>
                  <TextBox hasError={!!errors.bankName} {...register("bankName")} />
                </Field>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      <Section title={`${nEnclosures}. Enclosures & remarks`}>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Field label="Enclosures" required={!isReimbursement && paymentMode === "NEFT"} error={errors.enclosures?.message}>
            <TextArea rows={2} hasError={!!errors.enclosures} {...register("enclosures")} />
          </Field>
          <Field label="Special Remarks" required={!isReimbursement && paymentMode === "NEFT"} error={errors.specialRemarks?.message}>
            <TextArea rows={2} hasError={!!errors.specialRemarks} {...register("specialRemarks")} />
          </Field>
        </div>
      </Section>

      <Section title={`${nDocuments}. Documents`}>
        {attachmentError ? <Notice tone="error">{attachmentError}</Notice> : null}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {config.slots.map((slot) => (
            // The Tax Invoice here and the one in the auto-fill box above are ONE field (the same files, the same handler): there
            // is exactly one Tax Invoice per submission, and either control works on its own.
            <FileUploadSlot
              key={slot.docType}
              label={slot.label}
              required={slot.required}
              allowImages
              multiple={slot.maxFiles > 1}
              maxFiles={slot.maxFiles}
              maxFileMb={maxFileMb}
              files={filesBySlot[slot.docType] ?? []}
              onChange={(files) => handleSlotChange(slot.docType, files)}
              existingFileNames={existingAttachments?.[slot.docType]}
            />
          ))}
        </div>
        <p className="text-sm font-medium text-primary" aria-live="polite">
          {(attachmentTotalBytes / 1024 / 1024).toFixed(2)} MB of new attachments added
        </p>
      </Section>

      <div className="flex justify-end border-t border-border pt-6">
        <button type="submit" disabled={submitting} className="rounded-md bg-primary px-6 py-3 text-base font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:opacity-50">
          {submitText}
        </button>
      </div>
    </form>
  );
}
