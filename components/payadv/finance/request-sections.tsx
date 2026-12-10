import { BankDetailsMismatchBadge } from "@/components/payadv/finance/badges";
import { AttachmentPreview, InlineAttachmentPreview } from "@/components/payadv/finance/attachment-preview";
import { formatDateOnly, formatIstDateTime } from "@/lib/payadv/date-time";
import { DOC_TYPE_LABELS, formatBytes, formatRupees } from "@/lib/payadv/finance/display";
import type { FinanceRequestPage } from "@/lib/payadv/data/finance";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-title text-xl text-primary">{title}</h2>
      <div className="flex flex-col gap-2 rounded-2xl border bg-card p-4">{children}</div>
    </section>
  );
}

function Row({ label, value, block }: { label: string; value: string; block?: boolean }) {
  return (
    <div className={block ? "flex flex-col gap-1" : "flex items-baseline gap-2 text-sm"}>
      <span className="min-w-[200px] text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      {/* pre-wrap keeps a real multi-line address's line breaks intact even when it sits inline next to its label. */}
      <span className="text-sm whitespace-pre-wrap text-foreground">{value}</span>
    </div>
  );
}

const attachmentHref = (id: string) => `/api/payment-desk/attachments/${id}`;

function authorityStatusSuffix(r: { authorityApprovedAt: Date | null; authorityRejectedAt: Date | null }) {
  if (r.authorityApprovedAt) return ` · Recommended ${formatIstDateTime(r.authorityApprovedAt)}`;
  if (r.authorityRejectedAt) return ` · Sent back ${formatIstDateTime(r.authorityRejectedAt)}`;
  return " · Awaiting recommendation";
}

const DECISION_LABEL: Record<string, string> = { APPROVED: "Approved", SENT_BACK: "Sent back", REJECTED: "Rejected" };

/** Everything the original's request page showed, in its order: header, payee, reference, money, narrative, items, payment, people, Finance pipeline, attachments, audit trail. */
export function RequestSections({ detail }: { detail: FinanceRequestPage }) {
  const r = detail.request;
  const neft = r.paymentMode === "NEFT";
  return (
    <div className="flex flex-col gap-8 lg:col-span-2">
      <Section title="Header">
        <Row label="Form Date" value={formatDateOnly(r.formDate)} />
        <Row label="Financial Year" value={r.financialYear} />
      </Section>

      <Section title="Payee">
        <Row label="Payee Name" value={r.payeeName} />
        <Row label="Payee Address" value={r.payeeAddress} />
        <Row label="E-mail ID" value={r.payeeEmail ?? "-"} />
        <Row label="Contact Person" value={r.payeeContactPerson ?? "-"} />
        <Row label="Contact Phone" value={r.payeeContactPhone ?? "-"} />
        <Row label="GSTIN" value={r.payeeGstin ?? "-"} />
        <Row label="Udyam / MSME No." value={r.payeeUdyamNumber ?? "-"} />
      </Section>

      {neft ? (
        <Section title="Reference">
          <Row label="P.O. No. / Date" value={`${r.poNumber ?? "-"} / ${formatDateOnly(r.poDate)}`} />
          <Row label="Delivery Challan No. / Date" value={`${r.deliveryChallanNo ?? "-"} / ${formatDateOnly(r.deliveryChallanDate)}`} />
          <Row label="Bill No. / Date" value={`${r.billNo} / ${formatDateOnly(r.billDate)}`} />
        </Section>
      ) : null}

      <Section title="Money">
        {r.basicAmount !== null && r.gstAmount !== null ? (
          <>
            <Row label="Basic Amount Rs. (*Subject to TDS)" value={formatRupees(r.basicAmount)} />
            <Row label="GST Amount Rs." value={formatRupees(r.gstAmount)} />
            <Row label="Total Rs." value={formatRupees(r.amount)} />
          </>
        ) : (
          <Row label="Amount Rs." value={formatRupees(r.amount)} />
        )}
      </Section>

      <Section title="Narrative">
        <Row label="Nature of Expenditure" value={r.natureOfExpenditure} block />
        <Row label="Enclosures" value={r.enclosures ?? "-"} block />
        <Row label="Special Remarks" value={r.specialRemarks ?? "-"} block />
      </Section>

      {!neft ? (
        <Section title="Cash Voucher Items">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="pb-2">Bill Date</th>
                  <th className="pb-2">Bill No.</th>
                  <th className="pb-2">Nature of Expenditure</th>
                  <th className="pb-2 text-right">Amount</th>
                  <th className="pb-2 pl-3">Bill</th>
                </tr>
              </thead>
              <tbody>
                {detail.voucherItems.map((item) => {
                  const bill = item.attachmentId ? detail.attachments.find((attachment) => attachment.id === item.attachmentId) : undefined;
                  return (
                    <tr key={item.id} className="border-b last:border-0">
                      <td className="py-2">{formatDateOnly(item.billDate)}</td>
                      <td className="py-2">{item.billNo || "-"}</td>
                      <td className="py-2">{item.description}</td>
                      <td className="py-2 text-right">{formatRupees(item.amount)}</td>
                      <td className="py-2 pl-3">
                        {bill ? (
                          <AttachmentPreview fileName={bill.fileName} href={attachmentHref(bill.id)}>
                            Preview
                          </AttachmentPreview>
                        ) : (
                          "-"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section title="Payment">
        <Row label="Mode" value={r.paymentMode} />
        {neft ? (
          <>
            <Row label="Bank A/c No." value={r.bankAccountNo ?? "-"} />
            <Row label="IFSC" value={r.bankIfsc ?? "-"} />
            <Row label="Beneficiary Name" value={r.beneficiaryName ?? "-"} />
            <Row label="Bank Name" value={r.bankName ?? "-"} />
            {r.bankDetailsMismatch ? (
              <div className="flex items-baseline gap-2 text-sm">
                <span className="min-w-[200px] text-xs font-medium tracking-wide text-muted-foreground uppercase" />
                <BankDetailsMismatchBadge bankDetailsMismatch={r.bankDetailsMismatch} />
              </div>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="People">
        <Row label="Submitted By" value={`${r.submittedByName} (${r.submittedByEmail})`} />
        <Row label="Department" value={r.submittedByDepartment} />
        <Row label="Branch" value={r.branch ?? "-"} />
        <Row label="Recommending Authority" value={`${detail.authorityName ?? "-"}${authorityStatusSuffix(r)}`} />
      </Section>

      <Section title="Finance Pipeline">
        <Row label="Received & In Process" value={r.financeReceivedAt ? formatIstDateTime(r.financeReceivedAt) : "Pending"} />
        <Row label="Verified By" value={r.verifiedAt && r.verifiedBy ? `${r.verifiedBy} · ${formatIstDateTime(r.verifiedAt)}` : "Pending"} />
        <Row label="Payment Done" value={r.paymentDoneAt && r.paymentDoneBy ? `${r.paymentDoneBy} · ${formatIstDateTime(r.paymentDoneAt)}` : r.verifiedAt ? "Ready for Payment" : "Pending"} />
      </Section>

      {detail.approvals.length > 0 ? (
        <Section title="Approval Levels">
          <ul className="flex flex-col gap-2">
            {detail.approvals.map((a) => (
              <li key={a.id} className="border-b pb-2 text-sm last:border-0">
                <span className="font-medium text-primary">{a.stageName}</span>{" "}
                <span className="text-muted-foreground">
                  · {DECISION_LABEL[a.decision] ?? a.decision} by {a.actedByName} · {formatIstDateTime(a.actedAt)}
                  {a.revision > 0 ? ` · submission round ${a.revision + 1}` : ""}
                </span>
                {a.remarks ? <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{a.remarks}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Attachments">
        {detail.attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attachments.</p>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {detail.attachments.map((a) => (
              <InlineAttachmentPreview key={a.id} fileName={a.fileName} href={attachmentHref(a.id)} label={DOC_TYPE_LABELS[a.docType] ?? a.docType} meta={formatBytes(a.sizeBytes)} />
            ))}
          </div>
        )}
      </Section>

      <Section title="Audit Trail">
        {detail.audit.length === 0 ? (
          <p className="text-sm text-muted-foreground">No audit events yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {detail.audit.map((entry) => (
              <li key={entry.id} className="border-b pb-2 text-sm last:border-0">
                <span className="font-medium text-primary">{entry.action}</span>{" "}
                <span className="text-muted-foreground">
                  by {entry.actor} · {formatIstDateTime(entry.createdAt)}
                  {entry.ipAddress ? ` · ${entry.ipAddress}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
