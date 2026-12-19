"use client";

import { AlertTriangle, CheckCircle2, FileText, Flag, Pencil, Plus, Trash2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Can } from "@/components/auth/permissions-provider";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { clearContactMatchAction, deleteCertificateAction, deleteCompanyAction, deleteContactAction, deleteNdaAction, mergeContactAction } from "@/lib/actions/crm-companies";
import type { CompanyDetail } from "@/lib/crm-m3-data";
import { ContactDetailsMissing } from "@/components/crm/details-missing";
import { CERTIFICATE_KINDS, CONTACT_KINDS, NDA_KINDS, NDA_STATUSES, PHONE_KINDS, type PhoneKind } from "@/lib/crm/companies";
import { formatDate } from "@/lib/format";
import type { BlobEnv } from "@/lib/files";
import { stateByCode } from "@/lib/india";
import { cn } from "@/lib/utils";
import { CertificateDialog, ContactDialog, NdaDialog, type Cert, type Contact, type Nda } from "./company-dialogs";
import { CompanyForm, type CompanyFormValues } from "./company-form";

const STATE_STYLE = { valid: "text-emerald-800", expiring: "text-amber-800", expired: "text-red-700", no_date: "text-muted-foreground" } as const;

export function CompanyDetailView({ detail, uploadEnv, ndaTemplateId }: { detail: CompanyDetail; uploadEnv: BlobEnv; ndaTemplateId: string | null }) {
  const router = useRouter();
  const c = detail.company;
  const [editing, setEditing] = useState(false);
  const [contact, setContact] = useState<{ edit: Contact | null } | null>(null);
  const [cert, setCert] = useState<{ edit: Cert | null } | null>(null);
  const [nda, setNda] = useState<{ signing: Nda | null } | null>(null);
  const [reasonDialog, askReason] = useAskReason();
  const [pending, start] = useTransition();
  const refresh = () => router.refresh();
  const act = (fn: () => Promise<{ ok: boolean; message?: string }>, done?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      if (done) toast.success(done);
      refresh();
    });
  const typeNames = detail.lists.types.filter((t) => detail.typeIds.includes(t.id));
  const tagNames = detail.lists.tags.filter((t) => detail.tagIds.includes(t.id));
  const address = [c.addressLine1, c.addressLine2, [c.city, stateByCode(c.stateCode)?.name].filter(Boolean).join(", "), [c.country !== "India" ? c.country : null, c.pincode].filter(Boolean).join(" ")].filter(Boolean);

  const initial: CompanyFormValues = {
    name: c.name,
    addressLine1: c.addressLine1 ?? "",
    addressLine2: c.addressLine2 ?? "",
    city: c.city ?? "",
    stateCode: c.stateCode ?? "",
    country: c.country,
    pincode: c.pincode ?? "",
    gst: c.gstRegistered == null ? "" : c.gstRegistered ? "yes" : "no",
    gstin: c.gstin ?? "",
    pan: c.pan ?? "",
    udyamNo: c.udyamNo ?? "",
    website: c.website ?? "",
    notes: c.notes ?? "",
    typeIds: detail.typeIds,
    tagIds: detail.tagIds,
  };

  return (
    <div className="flex min-w-0 flex-col gap-6 wrap-anywhere">
      {reasonDialog}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-title text-3xl text-primary md:text-4xl">{c.name}</h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {typeNames.map((t) => (
              <span key={t.id} className="rounded-full border border-primary/30 bg-primary/10 px-3 py-0.5 text-sm font-medium text-primary">
                {t.name}
              </span>
            ))}
            {tagNames.map((t) => (
              <span key={t.id} className="rounded-full border bg-secondary px-3 py-0.5 text-sm font-medium">
                {t.name}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <HistoryButton kind="crm_company" id={c.id} name={c.name} />
        <Can perm="crm.edit">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> Edit details
            </Button>
            <Button
              variant="outline"
              disabled={pending}
              onClick={async () => {
                const reason = await askReason({ title: `Remove ${c.name}?`, description: "It leaves the list of companies. Its enquiries keep their own copy of the details. Say why.", confirmLabel: "Remove" });
                if (reason) act(() => deleteCompanyAction(c.id, reason), "Company removed");
              }}
            >
              <Trash2 aria-hidden /> Remove
            </Button>
          </div>
        </Can>
        </div>
      </header>

      {c.redFlag ? (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
          <Flag className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>Red flag.</strong> This customer was marked as suspicious{c.redFlagReason ? `: ${c.redFlagReason}` : "."} Check the customer history on a quotation before you quote.
          </p>
        </div>
      ) : null}

      {detail.certificateChecks.some((x) => x.state !== "valid") ? (
        <div role="status" className="flex flex-col gap-1.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-5 shrink-0" aria-hidden /> A discount depends on a certificate that needs attention
          </p>
          <ul className="list-disc pl-9 text-sm">
            {detail.certificateChecks.filter((x) => x.state !== "valid").map((x) => (
              <li key={x.kind}>{x.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <Section title="Details">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
          <Fact label="Address">{address.length ? address.map((l) => <div key={l}>{l}</div>) : null}</Fact>
          <Fact label="GST">{c.gstRegistered == null ? null : c.gstRegistered ? c.gstin : "Not registered under GST"}</Fact>
          <Fact label="PAN">{c.pan}</Fact>
          <Fact label="Udyam (MSME) no.">{c.udyamNo}</Fact>
          <Fact label="Website">{c.website}</Fact>
          <Fact label="Notes">{c.notes}</Fact>
        </dl>
      </Section>

      <Section
        title="Contact people"
        action={
          <Can perm="crm.edit">
            <Button size="sm" onClick={() => setContact({ edit: null })}>
              <Plus aria-hidden /> Add contact
            </Button>
          </Can>
        }
      >
        {!detail.contacts.length ? <p className="text-muted-foreground">No contact people yet. Every contact needs a mobile number and an email.</p> : null}
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {detail.contacts.map((p) => (
            <li key={p.id} className="flex flex-col gap-1.5 rounded-xl border p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-semibold">{p.name}</p>
                  <p className="text-sm text-muted-foreground">{[p.designation, p.kind === "ACCOUNTS" ? CONTACT_KINDS.ACCOUNTS : null].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  {p.isPrimary ? <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">Main contact</span> : null}
                  {p.isSenior ? <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-medium text-violet-800">Senior</span> : null}
                </div>
              </div>
              <ContactDetailsMissing contact={p} className="w-fit" />
              {p.possibleMatch ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950">
                  <p className="font-medium">Possible match{p.possibleMatch.name ? ` with ${p.possibleMatch.name}` : ""}</p>
                  <p>The website or an import added this person, and they look like a contact already here. Nothing of the other contact was changed.</p>
                  <Can perm="crm.edit">
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={pending || !p.possibleMatch.name}
                        onClick={async () => {
                          const reason = await askReason({ title: `Merge ${p.name} into ${p.possibleMatch?.name}?`, description: "Their phones and emails are added to the other contact, enquiries move to it, and this one is removed. Say why you are sure it is the same person.", confirmLabel: "Merge" });
                          if (reason) act(() => mergeContactAction(p.id, reason), "Contacts merged");
                        }}
                      >
                        Merge
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={async () => {
                          const reason = await askReason({ title: `Is ${p.name} a different person?`, description: "The mark is cleared and both contacts stay. Say how you know.", confirmLabel: "Not the same person" });
                          if (reason) act(() => clearContactMatchAction(p.id, reason), "Mark cleared");
                        }}
                      >
                        Not the same person
                      </Button>
                    </div>
                  </Can>
                </div>
              ) : null}
              <ul className="text-sm">
                {p.phones.map((x) => (
                  <li key={x.number}>
                    <a href={`tel:+91${x.number}`} className="font-medium text-primary underline-offset-4 hover:underline">
                      {x.number}
                    </a>{" "}
                    <span className="text-muted-foreground">{PHONE_KINDS[x.kind as PhoneKind]?.toLowerCase()}</span>
                  </li>
                ))}
                {p.emails.map((x) => (
                  <li key={x.email}>
                    <a href={`mailto:${x.email}`} className="font-medium text-primary underline-offset-4 hover:underline">
                      {x.email}
                    </a>
                    {x.label ? <span className="text-muted-foreground"> {x.label}</span> : null}
                  </li>
                ))}
              </ul>
              <Can perm="crm.edit">
                <div className="mt-1 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setContact({ edit: p })}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={async () => {
                      const reason = await askReason({ title: `Remove ${p.name}?`, description: "Enquiries that named this person keep their details. Say why.", confirmLabel: "Remove" });
                      if (reason) act(() => deleteContactAction(p.id, reason), "Contact removed");
                    }}
                  >
                    <Trash2 aria-hidden /> Remove
                  </Button>
                </div>
              </Can>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="MSME and MCCIA certificates"
        action={
          <Can perm="crm.edit">
            <Button size="sm" onClick={() => setCert({ edit: null })}>
              <Plus aria-hidden /> Add certificate
            </Button>
          </Can>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">A discount for an MSME or MCCIA member depends on its certificate. You are warned {detail.alertDays} days before one runs out.</p>
        {!detail.certificates.length ? <p className="text-muted-foreground">No certificate on file.</p> : null}
        <ul className="flex flex-col gap-2">
          {detail.certificates.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {CERTIFICATE_KINDS[x.kind as keyof typeof CERTIFICATE_KINDS] ?? x.kind} <span className="font-normal text-muted-foreground">no. {x.number}</span>
                </p>
                <p className={cn("flex items-center gap-1.5 text-sm font-medium", STATE_STYLE[x.status.state])}>
                  {x.status.state === "valid" ? <CheckCircle2 className="size-4" aria-hidden /> : x.status.state === "expired" ? <XCircle className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
                  {x.status.message}
                  {x.expiresOn ? <span className="font-normal text-muted-foreground"> (until {formatDate(x.expiresOn)})</span> : null}
                </p>
              </div>
              {x.fileId ? (
                <a href={`/api/files/${x.fileId}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
                  <FileText className="size-4" aria-hidden /> {x.fileName ?? "View"}
                </a>
              ) : x.fileLocked ? (
                <span className="text-sm text-muted-foreground">A copy is kept. Only some people can open it.</span>
              ) : (
                <span className="text-sm text-muted-foreground">No copy uploaded</span>
              )}
              <Can perm="crm.edit">
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => setCert({ edit: x })}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    aria-label="Remove certificate"
                    onClick={async () => {
                      const reason = await askReason({ title: "Remove this certificate?", description: "Its uploaded copy stays in storage but is no longer linked. Say why.", confirmLabel: "Remove" });
                      if (reason) act(() => deleteCertificateAction(x.id, reason), "Certificate removed");
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </Can>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="NDAs"
        action={
          <Can perm="crm.edit">
            <Button size="sm" onClick={() => setNda({ signing: null })}>
              <Plus aria-hidden /> Add NDA
            </Button>
          </Can>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          Share ACDRI&apos;s NDA and upload the signed copy, or attach the customer&apos;s own NDA.{" "}
          {ndaTemplateId ? (
            <a href={`/api/files/${ndaTemplateId}?download=1`} className="font-medium text-primary underline-offset-4 hover:underline">
              Download ACDRI&apos;s NDA to share
            </a>
          ) : (
            <span>ACDRI&apos;s NDA template is added in Settings &gt; CRM.</span>
          )}
        </p>
        {!detail.ndas.length ? <p className="text-muted-foreground">No NDA recorded.</p> : null}
        <ul className="flex flex-col gap-2">
          {detail.ndas.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{NDA_KINDS[n.kind as keyof typeof NDA_KINDS]}</p>
                <p className="text-sm text-muted-foreground">
                  {NDA_STATUSES[n.status as keyof typeof NDA_STATUSES]}
                  {n.sharedOn ? ` · shared ${formatDate(n.sharedOn)}` : ""}
                  {n.signedOn ? ` · signed ${formatDate(n.signedOn)}` : ""}
                  {n.leadNo ? ` · enquiry ${n.leadNo}` : ""}
                </p>
              </div>
              {n.fileId ? (
                <a href={`/api/files/${n.fileId}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
                  <FileText className="size-4" aria-hidden /> {n.fileName ?? "View"}
                </a>
              ) : n.fileLocked ? (
                <span className="text-sm text-muted-foreground">A copy is kept. Only some people can open it.</span>
              ) : null}
              <Can perm="crm.edit">
                <div className="flex gap-1">
                  {n.kind === "ACDRI" && n.status === "SHARED" ? (
                    <Button size="sm" variant="outline" onClick={() => setNda({ signing: n })}>
                      Upload signed copy
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    aria-label="Remove NDA"
                    onClick={async () => {
                      const reason = await askReason({ title: "Remove this NDA?", description: "Only the record is removed. Say why.", confirmLabel: "Remove" });
                      if (reason) act(() => deleteNdaAction(n.id, reason), "NDA removed");
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </Can>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Enquiries (${detail.enquiries.length})`}>
        {!detail.enquiries.length ? <p className="text-muted-foreground">No enquiries from this company yet.</p> : null}
        <ul className="flex flex-col divide-y rounded-xl border">
          {detail.enquiries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <Link href={`/crm/enquiries/${e.id}`} className="font-semibold text-primary underline-offset-4 hover:underline">
                {e.leadNo}
              </Link>
              <span className="min-w-0 flex-1 truncate">{e.title}</span>
              <span className="rounded-full border bg-secondary px-2.5 py-0.5 text-xs font-medium">{e.stageName}</span>
              <span className="text-sm text-muted-foreground">{e.enquiryDate ? formatDate(e.enquiryDate) : formatDate(e.createdAt.slice(0, 10))}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Sheet open={editing} onOpenChange={setEditing}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          <SheetHeader className="border-b p-5 pr-12">
            <SheetTitle className="text-xl wrap-anywhere">Edit {c.name}</SheetTitle>
            <SheetDescription>Address, GST details, customer types and tags.</SheetDescription>
          </SheetHeader>
          <div className="p-5">
            {editing ? (
              <CompanyForm
                companyId={c.id}
                initial={initial}
                lists={detail.lists}
                onCancel={() => setEditing(false)}
                onSaved={() => {
                  setEditing(false);
                  refresh();
                }}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
      <ContactDialog state={contact} companyId={c.id} onClose={() => setContact(null)} onSaved={refresh} />
      <CertificateDialog state={cert} companyId={c.id} env={uploadEnv} onClose={() => setCert(null)} onSaved={refresh} />
      <NdaDialog state={nda} companyId={c.id} env={uploadEnv} templateId={ndaTemplateId} onClose={() => setNda(null)} onSaved={refresh} />
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-base">{children || <span className="text-muted-foreground">Not added</span>}</dd>
    </div>
  );
}
