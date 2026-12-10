import { FileDown } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { BackLink } from "@/components/payadv/admin/shared";
import { AuthorityQueueActions } from "@/components/payadv/authority/queue-actions";
import { ApprovalLevelActions } from "@/components/payadv/authority/level-actions";
import { ResubmissionNotice } from "@/components/payadv/authority/resubmission-notice";
import { AttachmentPreview, InlineAttachmentPreview } from "@/components/payadv/dashboard/attachment-preview";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getApprovalDetail } from "@/lib/payadv/data/approvals";
import { formatDateOnly, formatIstDateTime } from "@/lib/payadv/date-time";
import { approvalsPath, attachmentPath, requestPdfPath } from "@/lib/payadv/links";

/** Reads who is signed in (and stops with forbidden() / notFound()), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval" };

export default function ApprovalDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

const amount = (value: string | null) => (value === null ? "-" : `₹ ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);
const dateOnly = (value: string | null) => (value ? formatDateOnly(value) : "-");

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const d = await getApprovalDetail((await params).id);
  const r = d.request;
  const neft = r.paymentMode === "NEFT";
  const waitingForAuthority = d.canActAsAuthority || (d.isExecutive && d.status === "SUBMITTED" && !d.decision.recommended && !d.decision.sentBack);
  return (
    <div className="flex flex-col gap-8">
      <div>
        <BackLink href={approvalsPath}>Back to Approvals</BackLink>
        <PageHeader
          title={d.reference}
          description={
            <>
              {d.documentLabel}
              {d.internalRef ? ` · Internal Ref.: ${d.internalRef}` : ""}
            </>
          }
          actions={
            <>
              <DecisionStatus d={d} waiting={waitingForAuthority} />
              <Button asChild variant="outline" size="sm">
                <a href={requestPdfPath(d.id)} download>
                  <FileDown aria-hidden /> Download {d.documentLabel}
                </a>
              </Button>
            </>
          }
        />
      </div>

      <ResubmissionNotice revisionCount={d.revisionCount} previousRemarks={d.previousRemarks} />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="flex flex-col gap-8 lg:col-span-2">
          <Section title="Submission">
            <Row label="Submitted By" value={`${r.submittedByName} (${r.submittedByEmail})`} />
            <Row label="Department" value={r.submittedByDepartment} />
            <Row label="Branch" value={r.branch ?? "-"} />
            <Row label="Submitted Date" value={formatIstDateTime(r.submittedAt)} />
            <Row label="Form Date" value={dateOnly(r.formDate)} />
            <Row label="Recommending Authority" value={d.authorityName ?? "-"} />
          </Section>

          <Section title="Payee">
            <Row label="Payee Name" value={r.payeeName} />
            <Row label="Payee Address" value={r.payeeAddress} />
            <Row label="Email" value={r.payeeEmail ?? "-"} />
            <Row label="Contact Person" value={r.payeeContactPerson ?? "-"} />
            <Row label="Contact Phone" value={r.payeeContactPhone ?? "-"} />
            <Row label="GSTIN" value={r.payeeGstin ?? "-"} />
            <Row label="Udyam / MSME No." value={r.payeeUdyamNumber ?? "-"} />
          </Section>

          {neft ? (
            <Section title="Bill & Reference">
              <Row label="P.O. No. / Date" value={`${r.poNumber ?? "-"} / ${dateOnly(r.poDate)}`} />
              <Row label="Delivery Challan No. / Date" value={`${r.deliveryChallanNo ?? "-"} / ${dateOnly(r.deliveryChallanDate)}`} />
              <Row label="Bill No. / Date" value={`${r.billNo} / ${dateOnly(r.billDate)}`} />
            </Section>
          ) : null}

          <Section title="Amount">
            {r.basicAmount !== null && r.gstAmount !== null ? (
              <>
                <Row label="Basic Amount (*Subject to TDS)" value={amount(r.basicAmount)} />
                <Row label="GST Amount" value={amount(r.gstAmount)} />
                <Row label="Total" value={amount(r.amount)} />
              </>
            ) : (
              <Row label="Total" value={amount(r.amount)} />
            )}
          </Section>

          {d.voucherItems.length ? (
            <Section title="Cash Voucher Items">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs text-muted-foreground uppercase">
                    <tr>
                      <th className="pb-2">Bill Date</th>
                      <th className="pb-2">Bill No.</th>
                      <th className="pb-2">Nature of Expenditure</th>
                      <th className="pb-2 text-right">Amount</th>
                      <th className="pb-2 pl-3">Bill</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.voucherItems.map((item) => {
                      const doc = item.attachmentId ? d.documents.find((x) => x.id === item.attachmentId) : undefined;
                      return (
                        <tr key={item.id} className="border-b last:border-0">
                          <td className="py-2">{dateOnly(item.billDate)}</td>
                          <td className="py-2">{item.billNo || "-"}</td>
                          <td className="py-2">{item.description}</td>
                          <td className="py-2 text-right">{amount(item.amount)}</td>
                          <td className="py-2 pl-3">{doc ? <AttachmentPreview fileName={doc.fileName} href={attachmentPath(doc.id)}>Preview</AttachmentPreview> : "-"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}

          <Section title="Details">
            <Row label="Nature of Expenditure" value={r.natureOfExpenditure} block />
            <Row label="Enclosures" value={r.enclosures ?? "-"} block />
            <Row label="Special Remarks" value={r.specialRemarks ?? "-"} block />
          </Section>

          <Section title="Payment">
            <Row label="Mode" value={r.paymentMode} />
            {neft ? (
              <>
                <Row label="Bank A/c No." value={r.bankAccountNo ?? "-"} />
                <Row label="IFSC" value={r.bankIfsc ?? "-"} />
                <Row label="Beneficiary Name" value={r.beneficiaryName ?? "-"} />
                <Row label="Bank Name" value={r.bankName ?? "-"} />
              </>
            ) : null}
          </Section>
        </div>

        <aside className="flex flex-col gap-8">
          <Section title="Attachments">
            {d.documents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No documents attached.</p>
            ) : (
              d.documents.map((doc) => <InlineAttachmentPreview key={doc.id} fileName={doc.fileName} href={attachmentPath(doc.id)} label={doc.label} />)
            )}
          </Section>

          <Section title={d.canActAsAuthority || d.levelAction ? "Decision" : "Decision Record"}>
            {d.canActAsAuthority ? (
              <AuthorityQueueActions requestId={d.id} revision={d.revisionCount} />
            ) : d.levelAction ? (
              <ApprovalLevelActions requestId={d.id} stageId={d.levelAction.stageId} stageName={d.levelAction.stageName} revision={d.revisionCount} />
            ) : waitingForAuthority && d.isExecutive ? (
              <p className="text-sm text-muted-foreground">The executive dashboard is read-only.</p>
            ) : (
              <DecisionRecord d={d} />
            )}
          </Section>

          {d.history.length ? (
            <Section title="Approval levels">
              <ul className="flex flex-col gap-3 text-sm">
                {d.history.map((h) => (
                  <li key={h.id} className="rounded-md border p-3">
                    <p className="font-medium text-primary">
                      {h.stageName}: {h.decision === "APPROVED" ? "Approved" : h.decision === "SENT_BACK" ? "Sent back" : "Rejected"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {h.actedByName} · {formatIstDateTime(h.actedAt)} · round {h.revision + 1}
                    </p>
                    {h.remarks ? <p className="mt-2 whitespace-pre-wrap text-muted-foreground">Remarks: {h.remarks}</p> : null}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <BackLink href={approvalsPath}>Back to Approvals</BackLink>
        </aside>
      </div>
    </div>
  );
}

type Detail = Awaited<ReturnType<typeof getApprovalDetail>>;

function DecisionStatus({ d, waiting }: { d: Detail; waiting: boolean }) {
  if (d.status === "REJECTED") return <span className="rounded-full border border-red-400 bg-red-100 px-3 py-1 text-sm font-medium text-red-950">Rejected</span>;
  if (d.decision.recommended) return <span className="rounded-full bg-[#2e8b57]/10 px-3 py-1 text-sm font-medium text-[#1f6b41]">Recommended</span>;
  if (d.decision.sentBack) return <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800">Sent Back</span>;
  if (waiting) return <span className="rounded-full bg-[#e8a33d]/15 px-3 py-1 text-sm font-medium text-[#8a5a12]">Pending My Recommendation</span>;
  return <span className="rounded-full bg-muted px-3 py-1 text-sm font-medium text-muted-foreground">{d.stageLabel}</span>;
}

function DecisionRecord({ d }: { d: Detail }) {
  if (d.decision.rejected)
    return (
      <div className="text-sm">
        <p className="font-medium text-red-950">Rejected {formatIstDateTime(d.decision.rejected.at)}</p>
        {d.decision.rejected.remarks ? <p className="mt-3 whitespace-pre-wrap text-muted-foreground">Remarks: {d.decision.rejected.remarks}</p> : null}
        <p className="mt-3 text-xs text-muted-foreground">This record is permanently closed and read-only.</p>
      </div>
    );
  if (d.decision.recommended || d.decision.sentBack) {
    const done = d.decision.recommended ?? d.decision.sentBack!;
    return (
      <div className="text-sm">
        <p className="font-medium text-primary">
          {d.decision.recommended ? "Recommended" : "Sent back"} {formatIstDateTime(done.at)}
        </p>
        {done.remarks ? <p className="mt-3 whitespace-pre-wrap text-muted-foreground">Remarks: {done.remarks}</p> : null}
        <p className="mt-3 text-xs text-muted-foreground">This record is read-only.</p>
      </div>
    );
  }
  return (
    <div className="text-sm">
      <p className="font-medium text-primary">{d.stageLabel}</p>
      <p className="mt-3 text-xs text-muted-foreground">Nothing is waiting for you on this request right now.</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-5">
      <h2 className="mb-4 text-xl font-semibold text-primary">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Row({ label, value, block = false }: { label: string; value: string; block?: boolean }) {
  return (
    <div className={block ? "flex flex-col gap-1" : "grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-3 text-sm"}>
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className="whitespace-pre-wrap">{value}</span>
    </div>
  );
}
