"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { quickAddLeadAction } from "@/lib/actions/crm";
import { mobileAndEmail } from "@/lib/crm/contact";
import { NEED_CUSTOMER_TYPE } from "@/lib/quotes/rate-kind";

/** Odoo-style quick add: a small form at the top of a column. */
export type QuickAddDraft = { title: string; companyName: string; contactName: string; mobile: string; email: string; sourceId: string; customerTypeId: string };

export function QuickAdd({
  stageId,
  sources,
  customerTypes,
  onDone,
  onCancel,
  onFullForm,
}: {
  stageId: string;
  sources: { id: string; name: string }[];
  /** Only the types that choose the list rate (MSME, OEM, Tier 1, Tier 2): the full form adds the others. */
  customerTypes: { id: string; name: string }[];
  onDone: (lead: { id: string; leadNo: string }) => void;
  onCancel: () => void;
  onFullForm?: (draft: QuickAddDraft) => void;
}) {
  const [v, setV] = useState<QuickAddDraft>({ title: "", companyName: "", contactName: "", mobile: "", email: "", sourceId: "", customerTypeId: "" });
  const [pending, start] = useTransition();
  const set = (k: Exclude<keyof QuickAddDraft, "sourceId" | "customerTypeId">) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.title.trim()) return void toast.error("Please enter the enquiry title.");
    if (!v.companyName.trim()) return void toast.error("Please enter the company name.");
    if (!v.contactName.trim()) return void toast.error("Please enter the contact person's name.");
    const contact = mobileAndEmail(v.mobile, v.email);
    if (contact.problem) return void toast.error(contact.problem);
    if (!v.sourceId) return void toast.error("Please choose where the enquiry came from (the source).");
    if (!v.customerTypeId) return void toast.error(NEED_CUSTOMER_TYPE);
    start(async () => {
      const r = await quickAddLeadAction({ stageId, ...v });
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Enquiry ${r.data.leadNo} added`);
      onDone(r.data);
    });
  };
  return (
    <form onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onCancel()} className="flex flex-col gap-2 rounded-xl border-2 border-primary/30 bg-card p-3 shadow-sm" aria-label="Quick add an enquiry">
      <Input aria-label="Enquiry title" placeholder="Enquiry title, e.g. 3D printing of 20 parts" value={v.title} onChange={set("title")} autoFocus maxLength={200} />
      <Input aria-label="Company" placeholder="Company" value={v.companyName} onChange={set("companyName")} maxLength={200} />
      <Input aria-label="Contact name" placeholder="Contact name" value={v.contactName} onChange={set("contactName")} maxLength={200} />
      <Input aria-label="Mobile number" placeholder="Mobile number *" inputMode="tel" value={v.mobile} onChange={set("mobile")} maxLength={20} autoComplete="off" />
      <Input aria-label="Email address" placeholder="Email address *" inputMode="email" value={v.email} onChange={set("email")} maxLength={120} autoComplete="off" />
      <Select value={v.sourceId} onValueChange={(sourceId) => setV({ ...v, sourceId })}>
        <SelectTrigger aria-label="Source" className="w-full">
          <SelectValue placeholder="Choose source" />
        </SelectTrigger>
        <SelectContent>
          {sources.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={v.customerTypeId} onValueChange={(customerTypeId) => setV({ ...v, customerTypeId })}>
        <SelectTrigger aria-label="Customer type" className="w-full">
          <SelectValue placeholder="Customer type *" />
        </SelectTrigger>
        <SelectContent>
          {customerTypes.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Add
        </Button>
        {onFullForm ? (
          <Button type="button" size="sm" variant="outline" onClick={() => onFullForm(v)}>
            Edit full details
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
