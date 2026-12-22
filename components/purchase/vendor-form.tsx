"use client";

import { FileText, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { askServicesChangeAction, askVendorApprovalAction, savePurchaseVendorAction, setVendorActiveAction } from "@/lib/actions/purchase-vendors";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { LIMIT } from "@/lib/purchase/limits";
import type { VendorInput, VendorService } from "@/lib/purchase/vendors";
import type { VendorView } from "@/lib/purchase/views";
import { VendorStateTag } from "./chrome";

interface Field {
  key: Exclude<keyof VendorInput, "agreementFileId">;
  label: string;
  max: number;
  area?: boolean;
  date?: boolean;
  hint?: string;
  upper?: boolean;
  numeric?: boolean;
}

const SECTIONS: { title: string; fields: Field[] }[] = [
  {
    title: "The vendor",
    fields: [
      { key: "name", label: "Vendor name", max: 120 },
      { key: "contactPerson", label: "Contact person", max: LIMIT.short },
      { key: "designation", label: "Designation", max: LIMIT.short },
      { key: "phone", label: "Phone", max: 30 },
      { key: "mobile", label: "Mobile", max: 30 },
      { key: "landline", label: "Landline", max: 30 },
      { key: "email", label: "Email", max: 120 },
      { key: "address", label: "Address", max: 300, area: true },
    ],
  },
  {
    title: "The company",
    fields: [
      { key: "turnover", label: "Turnover", max: 60 },
      { key: "employees", label: "Number of employees", max: 9, numeric: true },
      { key: "scopeOfSupply", label: "Scope of supply", max: LIMIT.line, area: true },
      { key: "certification", label: "Certification", max: LIMIT.line, area: true },
      { key: "pan", label: "PAN", max: 10, upper: true },
      { key: "gstin", label: "GSTIN", max: 15, upper: true },
      { key: "cin", label: "CIN", max: 21, upper: true },
      { key: "customerDetails", label: "Main customers", max: LIMIT.text, area: true },
      { key: "machineryDetails", label: "Machinery and facilities", max: LIMIT.text, area: true },
    ],
  },
  {
    title: "Terms",
    fields: [
      { key: "termsPayment", label: "Payment terms", max: LIMIT.line, area: true },
      { key: "termsDelivery", label: "Delivery terms", max: LIMIT.line, area: true },
      { key: "termsForwarding", label: "Forwarding terms", max: LIMIT.line, area: true },
      { key: "termsTesting", label: "Testing terms", max: LIMIT.line, area: true },
      { key: "termsOther", label: "Other terms", max: LIMIT.line, area: true },
    ],
  },
  {
    title: "Quality and handling",
    fields: [
      { key: "qualitySystem", label: "Quality system", max: LIMIT.line, area: true },
      { key: "orderHandling", label: "How orders are handled", max: LIMIT.line, area: true },
      { key: "materialHandling", label: "How material is handled", max: LIMIT.line, area: true },
    ],
  },
  {
    title: "Audit and approval notes",
    fields: [
      { key: "auditedBy", label: "Audited by", max: LIMIT.short },
      { key: "postAuditScore", label: "Post-audit score", max: 12, numeric: true, hint: "Filled in after the audit." },
      { key: "auditObservation", label: "Audit observation", max: LIMIT.text, area: true },
      { key: "approvalComments", label: "Approval comments", max: LIMIT.text, area: true },
    ],
  },
];

export function VendorForm({ data, uploadEnv }: { data: VendorView; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [v, setV] = useState<VendorInput>(data.values);
  const [services, setServices] = useState<VendorService[]>(data.services);
  const [newService, setNewService] = useState("");
  const [group, setGroup] = useState("");
  const [agreement, setAgreement] = useState<{ id: string; name: string } | null>(data.agreementFile);
  const [change, setChange] = useState<VendorService[] | null>(null);
  const isNew = data.id === "new";
  const waiting = data.state === "ASKED" || !!data.waiting;
  const editable = data.can.edit && data.state !== "ASKED";
  const servicesLocked = data.state === "APPROVED";
  const set = (k: keyof VendorInput, val: string) => setV((x) => ({ ...x, [k]: val }));

  const addTo = (list: VendorService[], label: string, categoryId: string | null) => {
    const t = label.replace(/\s+/g, " ").trim();
    if (!t) return list;
    if (list.some((s) => s.label.toLowerCase() === t.toLowerCase())) return list;
    if (list.length >= LIMIT.services) {
      toast.error(`A vendor can list up to ${LIMIT.services} services or item groups.`);
      return list;
    }
    return [...list, { label: t.slice(0, LIMIT.label), categoryId }];
  };

  function save() {
    run(
      () => savePurchaseVendorAction(isNew ? null : data.id, { ...v, agreementFileId: agreement?.id ?? null }, servicesLocked ? null : services),
      "Saved.",
      (r) => {
        if (isNew) router.replace(`/purchase/vendors/${r.id}`);
      },
    );
  }

  async function ask() {
    const reason = await askReason({
      title: "Send this vendor for approval?",
      description: "Say why this vendor is needed (for example, what they will supply). The approvers see it. Unsaved changes are not sent: save first.",
      confirmLabel: "Send for approval",
    });
    if (!reason) return;
    run(() => askVendorApprovalAction(data.id, reason), "Sent for approval.");
  }

  async function toggleActive() {
    const reason = await askReason({
      title: data.isActive ? "Make this vendor inactive?" : "Make this vendor active again?",
      description: data.isActive ? "An inactive vendor cannot be sent orders. The vendor is kept, with all history. Please say why." : "Please say why.",
      confirmLabel: data.isActive ? "Make inactive" : "Make active",
    });
    if (!reason) return;
    run(() => setVendorActiveAction(data.id, !data.isActive, reason), data.isActive ? "The vendor is inactive." : "The vendor is active again.");
  }

  async function sendChange() {
    if (!change) return;
    const reason = await askReason({ title: "Ask to change the services?", description: "The list changes only when it is approved. Please say why.", confirmLabel: "Send for approval" });
    if (!reason) return;
    run(() => askServicesChangeAction(data.id, change, reason), "Sent for approval.", () => setChange(null));
  }

  const picker = (list: VendorService[], setList: (l: VendorService[]) => void) => (
    <div className="flex flex-col gap-3">
      {list.length ? (
        <ul className="flex flex-wrap gap-2">
          {list.map((s) => (
            <li key={s.label} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-secondary/60 py-1 pr-1 pl-3 text-sm">
              <span className="wrap-anywhere">{s.label}</span>
              <button type="button" className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-secondary" aria-label={`Remove ${s.label}`} onClick={() => setList(list.filter((x) => x !== s))}>
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing listed yet.</p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className={fieldCls} placeholder="A service or what they supply" value={newService} maxLength={LIMIT.label} onChange={(e) => setNewService(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setList(addTo(list, newService, null)); setNewService(""); } }} />
        <Button type="button" variant="outline" onClick={() => { setList(addTo(list, newService, null)); setNewService(""); }}>
          <Plus aria-hidden /> Add
        </Button>
      </div>
      {data.categories.length ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <select className={selectCls} value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Pick an item group">
            <option value="">Or pick an item group</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            disabled={!group}
            onClick={() => {
              const c = data.categories.find((x) => x.id === group);
              if (c) setList(addTo(list, c.name, c.id));
              setGroup("");
            }}
          >
            <Plus aria-hidden /> Add group
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      {reasonDialog}
      <PageHeader
        title={isNew ? "Add a vendor" : v.name || "Vendor"}
        description={
          isNew ? "Fill in what you know and save. Send it for approval when the services are listed." : <VendorStateTag state={data.state} active={data.isActive} />
        }
        actions={!isNew ? <HistoryButton kind="pur_vendor" id={data.id} name={v.name} /> : null}
      />

      {waiting ? (
        <p className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-950" role="status">
          {data.waiting?.kind === "SERVICES" ? "A change of services is waiting for approval" : "This registration is waiting for approval"}
          {data.waiting ? `. ${data.waiting.line}.` : "."} It cannot be edited while it waits. To change it, withdraw the request first (My approvals).
          {data.waiting?.services ? ` Asked services: ${data.waiting.services.join(", ")}.` : ""}
        </p>
      ) : null}
      {data.state === "REJECTED" ? <p className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base text-red-950">This registration was not approved. See History for why. Change it and send it again.</p> : null}
      {data.state === "APPROVED" ? (
        <p className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base text-emerald-950">
          Approved{data.approvedAt ? ` on ${formatDate(data.approvedAt)}` : ""}
          {data.approvedByName ? ` by ${data.approvedByName}` : ""}. Orders can go to this vendor{data.isActive ? "" : ", but it is inactive now"}.
        </p>
      ) : null}
      {!data.isActive ? <p className="mb-4 rounded-xl border bg-secondary/50 px-4 py-3 text-base">Inactive{data.inactiveReason ? `: ${data.inactiveReason}` : ""}. The vendor and its history are kept.</p> : null}
      {data.suppliers.length ? <p className="mb-4 text-sm text-muted-foreground">Also in Inventory as: {data.suppliers.map((s) => s.name).join(", ")}.</p> : null}

      <div className="flex flex-col gap-5">
        {SECTIONS.map((sec) => (
          <Panel key={sec.title} title={sec.title}>
            <div className="grid gap-4 sm:grid-cols-2">
              {sec.fields.map((f) => (
                <Labelled key={f.key} label={f.label} hint={f.hint} className={f.area ? "sm:col-span-2" : undefined}>
                  {f.area ? (
                    <textarea className={textareaCls} rows={3} maxLength={f.max} value={v[f.key]} disabled={!editable} onChange={(e) => set(f.key, e.target.value)} />
                  ) : (
                    <input
                      className={fieldCls}
                      value={v[f.key]}
                      maxLength={f.max}
                      disabled={!editable}
                      inputMode={f.numeric ? "decimal" : undefined}
                      autoCapitalize={f.upper ? "characters" : undefined}
                      onChange={(e) => set(f.key, f.upper ? e.target.value.toUpperCase() : e.target.value)}
                    />
                  )}
                </Labelled>
              ))}
            </div>
          </Panel>
        ))}

        <Panel title="Services and item groups this vendor may provide" action={servicesLocked && data.can.edit && !waiting ? <Button type="button" variant="outline" size="sm" onClick={() => setChange(services)}>Ask to change the services</Button> : null}>
          {servicesLocked ? (
            <>
              <ul className="flex flex-wrap gap-2">
                {services.map((s) => (
                  <li key={s.label} className="rounded-full border bg-secondary/60 px-3 py-1 text-sm wrap-anywhere">
                    {s.label}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-muted-foreground">Approved. The list changes only when a change is approved too.</p>
              {change ? (
                <div className="mt-4 rounded-xl border p-4">
                  <p className="mb-3 font-medium">New list</p>
                  {picker(change, setChange)}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="button" disabled={pending || !change.length} onClick={sendChange}>
                      Send for approval
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setChange(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : editable ? (
            picker(services, setServices)
          ) : (
            <ul className="flex flex-wrap gap-2">
              {services.map((s) => (
                <li key={s.label} className="rounded-full border bg-secondary/60 px-3 py-1 text-sm wrap-anywhere">
                  {s.label}
                </li>
              ))}
              {!services.length ? <li className="text-sm text-muted-foreground">Nothing listed.</li> : null}
            </ul>
          )}
        </Panel>

        <Panel title="Supplier agreement">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Date signed">
              <input className={fieldCls} type="date" value={v.agreementSignedOn} disabled={!editable} onChange={(e) => set("agreementSignedOn", e.target.value)} />
            </Labelled>
            <div className="flex min-w-0 flex-col gap-1.5 text-base font-medium">
              <span>Signed agreement</span>
              {agreement ? (
                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/api/files/${agreement.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
                    <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{agreement.name}</span>
                  </a>
                  {editable ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setAgreement(null)}>
                      Remove
                    </Button>
                  ) : null}
                </div>
              ) : editable ? (
                <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setAgreement(f[0] ? { id: f[0].id, name: f[0].name } : null)} />
              ) : (
                <span className="text-sm font-normal text-muted-foreground">No file kept.</span>
              )}
            </div>
          </div>
        </Panel>
      </div>

      {data.can.edit ? (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
          {editable ? (
            <Button type="button" disabled={pending} onClick={save}>
              Save
            </Button>
          ) : null}
          {!isNew && data.can.ask && (data.state === "DRAFT" || data.state === "REJECTED") && !waiting ? (
            <Button type="button" variant="outline" disabled={pending} onClick={ask}>
              Send for approval
            </Button>
          ) : null}
          {!isNew && data.state === "NONE" ? <span className="text-sm text-muted-foreground">Save the registration first, then send it for approval.</span> : null}
          {!isNew && !data.can.ask && (data.state === "DRAFT" || data.state === "REJECTED") ? <span className="text-sm text-muted-foreground">Only Purchase asks for a vendor&apos;s approval (the approval table).</span> : null}
          {!isNew ? (
            <Button type="button" variant="ghost" disabled={pending} onClick={toggleActive} className="ml-auto">
              {data.isActive ? "Make inactive" : "Make active"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
