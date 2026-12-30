"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Building2, Check, ClipboardList, Expand, History, Loader2, NotebookPen, Plus, Save, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/common/confirm";
import { useAskReason } from "@/components/common/reason-dialog";
import { useEffect, useState, useTransition } from "react";
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { CustomerPicker } from "@/components/quotations/builder/customer-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { createLeadAction, createTagAction, earlierEnquiriesAction, findDuplicatesAction, updateLeadAction } from "@/lib/actions/crm";
import { searchCompaniesAction } from "@/lib/actions/crm-companies";
import type { CompanyMatch, EarlierEnquiry } from "@/lib/crm-m3-data";
import { isOtherName, NEED_EMAIL, NEED_MOBILE, OTHER_REASON_MIN, OTHER_REASON_PROBLEM, OTHER_TYPE_PROBLEM } from "@/lib/crm/companies";
import { normalizeMobile } from "@/lib/crm/contact";
import { formatDate } from "@/lib/format";
import { START_STAGE_KEY, startWithOfStage, type StartWith } from "@/lib/crm/start-with";
import { BOTH_CUSTOMER_TYPES, decidesRate, isMsmeName, isOemName, NEED_CUSTOMER_TYPE } from "@/lib/quotes/rate-kind";
import { todayInIndia } from "@/lib/tickets";
import type { LeadItemValues } from "@/lib/validation/lead";
import type { LeadFormOptions } from "@/lib/crm-data";
import type { Duplicates } from "@/db/lead-writer";
import { CATEGORY_LABELS } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { leadFormSchema, type LeadFormValues } from "@/lib/validation/lead";
import { PriorityStars } from "./lead-bits";
import { StateSelect } from "./state-select";

/** Saved by "Open full page", read by the full page, so nothing typed is lost. */
export const LEAD_DRAFT_KEY = "acdri-crm-lead-draft";

export function saveLeadDraft(values: LeadFormValues, leadId?: string) {
  try {
    sessionStorage.setItem(LEAD_DRAFT_KEY, JSON.stringify({ leadId: leadId ?? null, values }));
  } catch {}
}
export function takeLeadDraft(leadId?: string): LeadFormValues | null {
  try {
    const raw = sessionStorage.getItem(LEAD_DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { leadId: string | null; values: LeadFormValues };
    if ((d.leadId ?? null) !== (leadId ?? null)) return null;
    sessionStorage.removeItem(LEAD_DRAFT_KEY);
    return d.values;
  } catch {
    return null;
  }
}

const CATS = ["OEM", "TIER1", "TIER2", "MSME"] as const;

export function LeadForm({
  mode,
  leadId,
  initial,
  options,
  onSaved,
  onCancel,
  fullPageHref,
  wide = false,
  restoreDraft = false,
  onDirtyChange,
  emailMessageId,
}: {
  mode: "create" | "edit";
  leadId?: string;
  initial: LeadFormValues;
  options: LeadFormOptions;
  onSaved: (r: { id: string; leadNo?: string }) => void;
  onCancel: () => void;
  /** Shown in the side panel: opens the same form on its own page. */
  fullPageHref?: string;
  /** Full page: two columns on wide screens. */
  wide?: boolean;
  /** Full page: bring back what was typed in the side panel before "Open full page". */
  restoreDraft?: boolean;
  /** Tells the side panel whether there are unsaved changes (to warn before closing). */
  onDirtyChange?: (dirty: boolean) => void;
  /** An enquiry made from an Outlook email keeps that email (Inbox > Make enquiry). */
  emailMessageId?: string | null;
}) {
  const router = useRouter();
  const [dialog, confirm] = useConfirm();
  const [reasonDialog, askReason] = useAskReason();
  const [pending, start] = useTransition();
  const [tags, setTags] = useState(options.tags);
  const form = useForm<LeadFormValues>({ resolver: zodResolver(leadFormSchema) as Resolver<LeadFormValues>, defaultValues: initial, mode: "onTouched" });
  const { register, control, handleSubmit, formState, setValue, getValues } = form;
  const e = formState.errors;
  useUnsavedChangesWarning(formState.isDirty);
  useEffect(() => onDirtyChange?.(formState.isDirty), [formState.isDirty, onDirtyChange]);
  const w = useWatch({ control });
  const dirty = { shouldDirty: true, shouldValidate: formState.isSubmitted } as const;

  useEffect(() => {
    if (!restoreDraft) return;
    const draft = takeLeadDraft(leadId);
    if (!draft) return;
    for (const [k, v] of Object.entries(draft)) setValue(k as keyof LeadFormValues, v as never, { shouldDirty: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- stages offered: never straight to Lost (that needs a reason) ----------------------
  const currentStage = options.stages.find((s) => s.id === initial.stageId);
  // A stage that asks questions (GST details, how the customer confirmed) is chosen from the enquiry's own page, where the questions are asked.
  // A new enquiry starts at Test Request Form or Feasibility Check through "Start with", which asks what those need.
  const stageChoices = options.stages.filter((s) => (s.type !== "LOST" || s.id === initial.stageId) && (!s.asks?.some((a) => a !== "nda") || s.id === initial.stageId) && (mode === "edit" || startWithOfStage(s.key) === "NORMAL"));
  // Only the steps this board has, and not one that also asks how the customer confirmed (that is asked on the enquiry's page).
  const starts = (["TRF", "FEASIBILITY"] as const).flatMap((k) => {
    const s = options.stages.find((x) => x.key === START_STAGE_KEY[k] && !x.asks?.includes("confirmation"));
    return s ? [{ value: k as StartWith, label: s.name }] : [];
  });
  const startWith = mode === "create" ? (w.startWith ?? "NORMAL") : "NORMAL";

  // ---- duplicate check (never blocks saving) ---------------------------------------------
  const [dups, setDups] = useState<Duplicates | null>(null);
  const phone = w.phone ?? "";
  const email = w.email ?? "";
  const company = w.companyName ?? "";
  const linkedId = w.existingCustomer ? (w.customerId ?? "") : "";
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await findDuplicatesAction({ phone, email, companyName: company, excludeLeadId: leadId ?? null, excludeCustomerId: linkedId || null });
      if (r.ok) setDups(r.data);
    }, 450);
    return () => clearTimeout(t);
  }, [phone, email, company, leadId, linkedId]);

  const linkCustomer = (id: string) => {
    const c = options.customers.find((x) => x.id === id);
    if (!c) return;
    setValue("existingCustomer", true, dirty);
    setValue("customerId", c.id, dirty);
    setValue("companyName", c.companyName, dirty);
    setValue("contactName", c.pocName, dirty);
    setValue("designation", c.pocDesignation ?? "", dirty);
    setValue("phone", c.pocPhone, dirty);
    setValue("email", c.pocEmail, dirty);
    setValue("city", c.city, dirty);
    setValue("category", c.category, dirty);
    setValue("isMcciaMember", c.isMcciaMember ? "yes" : "no", dirty);
    setValue("mcciaMembershipId", c.mcciaMembershipId ?? "", dirty);
  };

  // ---- items: each for a department (and one of its services) ---------------------------------
  const items = (w.items ?? []) as LeadItemValues[];
  const setItems = (next: LeadItemValues[]) => setValue("items", next, dirty);
  const typeIds = (w.customerTypeIds ?? []) as string[];
  const typeNames = options.customerTypes.filter((t) => typeIds.includes(t.id)).map((t) => t.name);
  const typeIsOther = typeNames.some(isOtherName);
  const hadTypeOther = options.customerTypes.some((t) => initial.customerTypeIds.includes(t.id) && isOtherName(t.name));
  const sourceIsOther = isOtherName(options.sources.find((s) => s.id === w.sourceId)?.name);
  const [formError, setFormError] = useState<string | null>(null);

  // ---- company picker, contact choice, earlier enquiries ---------------------------------------
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<CompanyMatch[]>([]);
  const [picked, setPicked] = useState<CompanyMatch | null>(null);
  const [earlier, setEarlier] = useState<EarlierEnquiry[]>([]);
  useEffect(() => {
    const t = setTimeout(async () => {
      if (search.trim().length < 2) return void setMatches([]);
      const r = await searchCompaniesAction(search);
      if (r.ok) setMatches(r.data);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  // An enquiry that is already linked to a company shows that company's contacts.
  const linkedCompanyId = w.companyId ?? "";
  const linkedName = w.companyName ?? "";
  useEffect(() => {
    if (!linkedCompanyId || picked?.id === linkedCompanyId) return;
    void searchCompaniesAction(linkedName).then((r) => {
      const m = r.ok ? r.data.find((x) => x.id === linkedCompanyId) : undefined;
      if (m) setPicked(m);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedCompanyId]);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await earlierEnquiriesAction({ companyId: linkedCompanyId || null, companyName: linkedName, excludeLeadId: leadId ?? null });
      setEarlier(r.ok ? r.data : []);
    }, 500);
    return () => clearTimeout(t);
  }, [linkedCompanyId, linkedName, leadId]);

  const pickContactOf = (m: CompanyMatch, contactId: string) => {
    const c = m.contacts.find((x) => x.id === contactId);
    if (!c) {
      setValue("contactId", "", dirty);
      setValue("contactName", "", dirty);
      setValue("designation", "", dirty);
      setValue("phone", "", dirty);
      setValue("email", "", dirty);
      return;
    }
    setValue("contactId", c.id, dirty);
    setValue("contactName", c.name, dirty);
    setValue("designation", c.designation ?? "", dirty);
    setValue("phone", c.phone, dirty);
    setValue("email", c.email, dirty);
    const senior = m.contacts.find((x) => x.isSenior);
    if (senior && !getValues("seniorContactId")) setValue("seniorContactId", senior.id, dirty);
  };
  const pickCompany = (m: CompanyMatch) => {
    setPicked(m);
    setMatches([]);
    setSearch("");
    setValue("companyId", m.id, dirty);
    setValue("companyName", m.name, dirty);
    if (m.gstRegistered != null) {
      setValue("gstRegistered", m.gstRegistered ? "yes" : "no", dirty);
      setValue("gstin", m.gstin ?? "", dirty);
    }
    setValue("stateCode", m.stateCode ?? "", dirty);
    setValue("outsideIndia", m.outsideIndia, dirty);
    if (m.city) setValue("city", m.city, dirty);
    if (m.customerId && options.customers.some((c) => c.id === m.customerId)) linkCustomer(m.customerId);
    setValue("customerTypeIds", [...new Set([...typeIds, ...m.typeIds])].filter((id) => options.customerTypes.some((t) => t.id === id)), dirty);
    if (m.contacts[0]) pickContactOf(m, m.contacts[0].id);
    else {
      setValue("contactId", "", dirty);
      setValue("seniorContactId", "", dirty);
    }
  };
  const pickContact = (v: string) => picked && pickContactOf(picked, v === "new" ? "" : v);
  // Typing a different company name means it is no longer the picked one.
  const detachCompany = () => {
    setPicked(null);
    // The GST details filled in were the other company's.
    setValue("gstRegistered", "", dirty);
    setValue("gstin", "", dirty);
    setValue("stateCode", "", dirty);
    setValue("outsideIndia", false, dirty);
    setValue("companyId", "", dirty);
    setValue("contactId", "", dirty);
    setValue("seniorContactId", "", dirty);
  };
  const unpickCompany = () => {
    detachCompany();
    setValue("companyName", "", dirty);
  };

  // ---- tags: pick or type a new one -------------------------------------------------------
  const tagIds = (w.tagIds ?? []) as string[];
  const [newTag, setNewTag] = useState("");
  const addTag = () => {
    const name = newTag.trim();
    if (!name) return;
    const existing = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!tagIds.includes(existing.id)) setValue("tagIds", [...tagIds, existing.id], dirty);
      setNewTag("");
      return;
    }
    start(async () => {
      const r = await createTagAction(name);
      if (!r.ok) return void toast.error(r.message);
      setTags((t) => [...t, r.data]);
      setValue("tagIds", [...tagIds, r.data.id], dirty);
      setNewTag("");
      toast.success(`New tag “${r.data.name}” added`);
    });
  };

  // After saving into Won (and not yet a customer): the same question as dragging to Won.
  const finish = async (saved: { id: string; leadNo?: string }, askConvert: boolean, company: string) => {
    if (askConvert) {
      const yes = await confirm({
        title: `Make ${company} a customer now?`,
        description: "You'll get the customer form with the enquiry's details filled in. Add the address, GST and PAN, then save.",
        confirmLabel: "Yes, convert",
        cancelLabel: "Later",
      });
      if (yes) return router.push(`/customers/new?lead=${saved.id}`);
    }
    onSaved(saved);
  };

  const onSubmit = (ev: React.FormEvent<HTMLFormElement>) =>
    handleSubmit(
      (v) =>
        start(async () => {
          const linked = v.existingCustomer && !!v.customerId;
          setFormError(null);
          // The same rules the server checks, said before saving. An older enquiry may still be edited as it is.
          const problem =
            mode === "create" && !v.items.length
              ? "Please add at least one item, and choose its department."
              : mode === "create" && !options.customerTypes.some((t) => v.customerTypeIds.includes(t.id) && decidesRate(t.name))
              ? NEED_CUSTOMER_TYPE
              : v.items.some((i) => !i.deptCode)
                ? "Every item needs a department. Please choose one, or remove the item."
                : mode === "create" && !normalizeMobile(v.phone)
                  ? NEED_MOBILE
                  : mode === "create" && !v.email.trim()
                    ? NEED_EMAIL
                    : sourceIsOther && v.sourceOtherReason.trim().length < OTHER_REASON_MIN && (mode === "create" || !!initial.sourceOtherReason)
                      ? OTHER_REASON_PROBLEM
                      : typeIsOther && v.customerTypeOther.trim().length < OTHER_REASON_MIN && (!hadTypeOther || !!initial.customerTypeOther)
                        ? OTHER_TYPE_PROBLEM
                        : null;
          if (problem) {
            setFormError(problem);
            return void toast.error(problem);
          }
          if (mode === "create") {
            // An enquiry dated before today is a backdated entry: it needs a reason.
            let backdateReason: string | null = null;
            if (v.enquiryDate && v.enquiryDate < todayInIndia()) {
              backdateReason = await askReason({ title: "Why is the enquiry dated earlier?", description: "The date is before today, so a reason is kept in the history.", confirmLabel: "Add enquiry" });
              if (!backdateReason) return;
            }
            const r = await createLeadAction(v, emailMessageId ?? null, backdateReason);
            if (!r.ok) return void toast.error(r.message);
            form.reset(v);
            toast.success(`Enquiry ${r.data.leadNo} added`, r.data.trfMessage ? { description: r.data.trfMessage } : undefined);
            const won = v.startWith === "NORMAL" && options.stages.find((s) => s.id === v.stageId)?.type === "WON";
            void finish(r.data, won && !linked, v.companyName);
          } else {
            // Every edit needs a reason. Nothing changed: nothing to save, nothing to explain.
            if (!formState.isDirty) {
              toast.success("No changes to save");
              return void finish({ id: leadId! }, false, v.companyName);
            }
            const reason = await askReason({ title: "Why are you changing this enquiry?", description: "Every change needs a reason. It is kept in the history.", confirmLabel: "Save changes" });
            if (!reason) return;
            const r = await updateLeadAction(leadId!, v, reason);
            if (!r.ok) return void toast.error(r.message);
            form.reset(v);
            const won = r.data.moved?.changed && r.data.moved.toType === "WON";
            toast.success(won ? `“${v.title}” is won` : r.data.changed ? "Enquiry saved" : "No changes to save");
            void finish({ id: leadId! }, !!won && !r.data.moved?.customerId, v.companyName);
          }
        }),
      () => toast.error("Some details need a second look. Please check the fields marked in red."),
    )(ev);

  const grid = wide ? "grid grid-cols-1 gap-5 md:grid-cols-2" : "grid grid-cols-1 gap-5";
  const span = wide ? "md:col-span-2" : "";

  const customerDup = dups?.customers.find((c) => c.id !== linkedId);
  const leadDups = dups?.leads ?? [];

  return (
    <>
    {reasonDialog}
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {dialog}
      {fullPageHref ? (
        <div className="flex justify-end">
          <Button asChild variant="ghost" size="sm" onClick={() => saveLeadDraft(getValues(), leadId)}>
            {/* What's typed is carried over, so no "unsaved changes" warning here. */}
            <Link href={fullPageHref} data-skip-unsaved>
              <Expand aria-hidden /> Open full page
            </Link>
          </Button>
        </div>
      ) : null}

      {/* Card 1: Enquiry */}
      <Card title="Enquiry" icon={<ClipboardList className="size-5" />}>
        <div className={grid}>
          <Field label="Enquiry title" required error={e.title?.message} helper="e.g. 3D printing of 20 prototype parts (up to 200 letters)" className={span}>
            {(p) => <Input {...p} {...register("title")} maxLength={200} />}
          </Field>
          <Field label="Enquiry date" required error={e.enquiryDate?.message} helper="The day the enquiry came in">
            {(p) => <Input {...p} type="date" max={todayInIndia()} {...register("enquiryDate")} />}
          </Field>
          <Field label="Source" required error={e.sourceId?.message} helper="Where the enquiry came from">
            {(p) => (
              <Controller
                control={control}
                name="sourceId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={(v) => field.onChange(v)}>
                    <SelectTrigger {...p} className="w-full" onBlur={field.onBlur}>
                      <SelectValue placeholder="Choose source" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.sources.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          {sourceIsOther ? (
            <Field label="Why “Other”?" required error={e.sourceOtherReason?.message} helper="Say where it came from, in a few words" className={span}>
              {(p) => <Input {...p} {...register("sourceOtherReason")} maxLength={300} />}
            </Field>
          ) : null}
          {mode === "create" && starts.length ? (
            <div className={cn("flex flex-col gap-3", span)}>
              <div>
                <span className="text-base font-medium">Start with</span>
                <p className="text-sm text-muted-foreground">Where this enquiry begins on the board.</p>
              </div>
              <div role="group" aria-label="Start with" className="flex flex-wrap gap-2">
                {[{ value: "NORMAL" as StartWith, label: "Normal" }, ...starts].map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    aria-pressed={startWith === s.value}
                    onClick={() => setValue("startWith", s.value, dirty)}
                    className={cn("inline-flex min-h-11 items-center justify-center rounded-xl border px-4 py-2 text-left font-medium", startWith === s.value ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {startWith !== "NORMAL" ? (
                <div className="flex flex-col gap-4 rounded-xl border p-3">
                  <p className="text-sm text-muted-foreground">This passes over Contacted, so its two questions are asked here.</p>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-base font-medium">
                      GST details <span className="text-destructive">*</span>
                    </span>
                    <div role="group" aria-label="Registered under GST?" className="flex flex-wrap gap-2">
                      {(["yes", "no"] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={w.gstRegistered === v}
                          onClick={() => {
                            setValue("gstRegistered", v, dirty);
                            if (v === "no") setValue("gstin", "", dirty);
                          }}
                          className={cn("inline-flex h-11 min-w-28 items-center justify-center rounded-xl border px-4 font-medium", w.gstRegistered === v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
                        >
                          {v === "yes" ? "GST registered" : "Not registered"}
                        </button>
                      ))}
                    </div>
                    {e.gstRegistered ? (
                      <p role="alert" className="text-sm font-medium text-destructive">
                        {e.gstRegistered.message}
                      </p>
                    ) : null}
                  </div>
                  {w.gstRegistered === "yes" ? (
                    <Field label="GST number" required error={e.gstin?.message} helper="15 characters, e.g. 27AABCU9603R1ZM">
                      {(p) => <Input {...p} {...register("gstin", { setValueAs: (v: string) => v.toUpperCase() })} className="uppercase" maxLength={15} autoCapitalize="characters" />}
                    </Field>
                  ) : null}
                  {w.gstRegistered === "no" && !w.outsideIndia ? (
                    <Field label="Customer's state" required error={e.stateCode?.message} helper="A quotation needs it to work out the GST.">
                      {(p) => <StateSelect field={p} value={w.stateCode ?? ""} onChange={(v) => setValue("stateCode", v, { ...dirty, shouldValidate: !!e.stateCode })} />}
                    </Field>
                  ) : null}
                  <Field label="Pending project details" required error={e.pendingDetails?.message} helper="What is still needed from the customer, e.g. drawings, sample quantity, test standard. Or “Nothing pending”.">
                    {(p) => <Textarea {...p} rows={3} {...register("pendingDetails")} maxLength={2000} />}
                  </Field>
                </div>
              ) : null}
            </div>
          ) : null}
          {startWith === "NORMAL" ? (
          <Field label="Stage" required error={e.stageId?.message} helper={currentStage?.type === "LOST" ? "To reopen it, choose an open stage." : "A stage that asks questions is chosen from the enquiry's page."}>
            {(p) => (
              <Controller
                control={control}
                name="stageId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...p} className="w-full">
                      <SelectValue placeholder="Choose stage" />
                    </SelectTrigger>
                    <SelectContent>
                      {stageChoices.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          ) : null}
          <div className="flex flex-col gap-2">
            <span className="text-base font-medium">
              Customer type {mode === "create" ? <span className="text-destructive">*</span> : <span className="font-normal text-muted-foreground">(optional)</span>}
            </span>
            <p className="text-sm text-muted-foreground">MSME, OEM, Tier 1 or Tier 2 chooses the quotation&apos;s list rate. Add any others that apply.</p>
            <div role="group" aria-label="Customer type" className="flex flex-wrap gap-2">
              {options.customerTypes.map((t) => {
                const on = typeIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setValue("customerTypeIds", on ? typeIds.filter((x) => x !== t.id) : [...typeIds, t.id], dirty)}
                    className={cn("inline-flex h-10 items-center rounded-full border px-4 text-sm font-medium", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
            {typeIsOther ? (
              <Field label="What is the customer?" required error={e.customerTypeOther?.message} helper="A few words, e.g. College project team, Government office">
                {(p) => <Input {...p} {...register("customerTypeOther")} maxLength={200} />}
              </Field>
            ) : null}
            {mode === "create" && formState.submitCount > 0 && !typeNames.some(decidesRate) ? (
              <p role="alert" className="text-sm font-medium text-destructive">
                {NEED_CUSTOMER_TYPE}
              </p>
            ) : null}
            {typeNames.some(isMsmeName) && typeNames.some(isOemName) ? (
              <p role="status" className="text-sm text-amber-800">
                {BOTH_CUSTOMER_TYPES}
              </p>
            ) : null}
          </div>

          <div className={cn("flex flex-col gap-3", span)}>
            <div>
              <span className="text-base font-medium">
                Items <span className="text-destructive">*</span>
              </span>
              <p className="text-sm text-muted-foreground">One enquiry can have several items, each for its own department. Choose the department, then its service.</p>
            </div>
            {items.map((it, i) => {
              const list = options.services.filter((s) => s.deptCode === it.deptCode);
              return (
                <fieldset key={i} className="flex flex-col gap-3 rounded-xl border p-3">
                  <legend className="px-1 text-sm font-semibold text-primary">Item {i + 1}</legend>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`item-dept-${i}`} className="text-sm font-medium">
                        Department <span className="text-destructive">*</span>
                      </label>
                      <Select value={it.deptCode || undefined} onValueChange={(v) => setItems(items.map((x, n) => (n === i ? { ...x, deptCode: v, serviceId: null } : x)))}>
                        <SelectTrigger id={`item-dept-${i}`} className="w-full">
                          <SelectValue placeholder="Choose department" />
                        </SelectTrigger>
                        <SelectContent>
                          {options.departments.map((d) => (
                            <SelectItem key={d.code} value={d.code}>
                              {d.code} · {d.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`item-svc-${i}`} className="text-sm font-medium">
                        Service <span className="font-normal text-muted-foreground">(optional)</span>
                      </label>
                      <Select value={it.serviceId ? String(it.serviceId) : "none"} onValueChange={(v) => setItems(items.map((x, n) => (n === i ? { ...x, serviceId: v === "none" ? null : Number(v) } : x)))} disabled={!it.deptCode}>
                        <SelectTrigger id={`item-svc-${i}`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{it.deptCode ? "Not sure yet" : "Choose a department first"}</SelectItem>
                          {list.map((s) => (
                            <SelectItem key={s.id} value={String(s.id)}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2">
                      <label htmlFor={`item-desc-${i}`} className="text-sm font-medium">
                        What is wanted <span className="font-normal text-muted-foreground">(optional)</span>
                      </label>
                      <Input id={`item-desc-${i}`} value={it.description} maxLength={500} placeholder="e.g. Tensile test on 30 rubber samples" onChange={(ev) => setItems(items.map((x, n) => (n === i ? { ...x, description: ev.target.value } : x)))} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`item-qty-${i}`} className="text-sm font-medium">
                        Quantity <span className="font-normal text-muted-foreground">(optional)</span>
                      </label>
                      <Input id={`item-qty-${i}`} value={it.quantity} maxLength={60} placeholder="e.g. 30 samples" onChange={(ev) => setItems(items.map((x, n) => (n === i ? { ...x, quantity: ev.target.value } : x)))} />
                    </div>
                    {items.length > 1 ? (
                      <div className="flex items-end sm:justify-end">
                        <Button type="button" variant="ghost" onClick={() => setItems(items.filter((_, n) => n !== i))}>
                          <Trash2 aria-hidden /> Remove this item
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </fieldset>
              );
            })}
            <div>
              <Button type="button" variant="outline" onClick={() => setItems([...items, { deptCode: "", serviceId: null, description: "", quantity: "" }])} disabled={items.length >= 20}>
                <Plus aria-hidden /> Add another item
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-base font-medium">Priority</span>
            <div className="flex min-h-11 items-center">
              <PriorityStars size="md" value={w.priority ?? 0} onChange={(v) => setValue("priority", v, dirty)} />
            </div>
          </div>

          <div className={cn("flex flex-col gap-2", span)}>
            <span className="text-base font-medium">
              Tags <span className="font-normal text-muted-foreground">(optional)</span>
            </span>
            <div role="group" aria-label="Tags" className="flex flex-wrap gap-2">
              {tags.map((t) => {
                const on = tagIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setValue("tagIds", on ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id], dirty)}
                    className={cn("inline-flex h-9 items-center rounded-full border px-3 text-sm font-medium", on ? "border-violet-600 bg-violet-600 text-white" : "bg-card hover:border-violet-300")}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
            <div className="flex max-w-sm gap-2">
              <Input
                aria-label="New tag"
                placeholder="Type a new tag"
                value={newTag}
                maxLength={60}
                onChange={(ev) => setNewTag(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    addTag();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addTag} disabled={!newTag.trim() || pending}>
                <Plus aria-hidden /> Add
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Card 2: Company and contact */}
      <Card title="Company and contact" icon={<Building2 className="size-5" />}>
        <div className={grid}>
          <div className={cn("flex flex-col gap-2", span)}>
            <label className="flex min-h-11 items-center gap-3">
              <Controller
                control={control}
                name="existingCustomer"
                render={({ field }) => (
                  <Switch
                    checked={field.value}
                    onCheckedChange={(v) => {
                      field.onChange(v);
                      if (!v) setValue("customerId", "", dirty);
                    }}
                    aria-label="Existing customer?"
                  />
                )}
              />
              <span className="text-base font-medium">Existing customer?</span>
            </label>
            {w.existingCustomer ? (
              <Field label="Customer" required error={e.customerId?.message} helper="Fills in the details below. You can still change them for this enquiry.">
                {() => <CustomerPicker customers={options.customers} value={w.customerId || null} onChange={linkCustomer} />}
              </Field>
            ) : null}
          </div>

          <div className={cn("flex flex-col gap-1.5", span)}>
            <label htmlFor="company-search" className="text-base font-medium">
              Find a company already in the CRM <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="company-search" value={search} onChange={(ev) => setSearch(ev.target.value)} placeholder="Type the first letters of the company name" className="h-12 pl-11" autoComplete="off" />
            </div>
            {matches.length ? (
              <ul className="flex flex-col divide-y rounded-xl border bg-card" aria-label="Companies found">
                {matches.map((m) => (
                  <li key={m.id}>
                    <button type="button" className="flex w-full flex-col items-start px-3 py-2.5 text-left hover:bg-secondary" onClick={() => pickCompany(m)}>
                      <span className="font-medium">{m.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {[m.city, m.contacts.length ? `${m.contacts.length} contact${m.contacts.length === 1 ? "" : "s"}` : "no contacts yet"].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {picked ? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-emerald-800">
                <Check className="size-4" aria-hidden /> Using <strong>{picked.name}</strong> from the CRM.
                <Link href={`/crm/companies/${picked.id}`} target="_blank" className="font-medium underline underline-offset-2">
                  Open the company
                </Link>
                <button type="button" className="font-medium underline underline-offset-2" onClick={unpickCompany}>
                  Use a different company
                </button>
              </p>
            ) : null}
          </div>

          {customerDup || leadDups.length ? (
            <div role="status" className={cn("flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900", span)}>
              {customerDup ? (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden />
                  <span>
                    A customer with this {customerDup.matchedOn.join(" and ")} already exists: <strong>{customerDup.companyName}</strong>.
                  </span>
                  {options.customers.some((c) => c.id === customerDup.id) ? (
                    <Button type="button" size="xs" variant="outline" className="border-amber-400 bg-white" onClick={() => linkCustomer(customerDup.id)}>
                      Link to it?
                    </Button>
                  ) : null}
                </p>
              ) : null}
              {leadDups.slice(0, 3).map((d) => (
                <p key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden />
                  <span>
                    An enquiry with this {d.matchedOn.join(" and ")} already exists: <strong>{d.leadNo}</strong>, {d.title} ({d.companyName}).
                  </span>
                  <Link href={`/crm/enquiries/${d.id}`} target="_blank" className="font-medium underline underline-offset-2">
                    Open it
                  </Link>
                </p>
              ))}
              <p className="text-xs">This is only a reminder. You can still save.</p>
            </div>
          ) : null}

          {earlier.length ? (
            <div role="status" className={cn("flex flex-col gap-1.5 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950", span)}>
              <p className="flex items-center gap-2 font-medium">
                <History className="size-4 shrink-0" aria-hidden /> {earlier.length === 1 ? "This company enquired once before" : `This company has enquired ${earlier.length} times before`}
              </p>
              <ul className="flex flex-col gap-1">
                {earlier.slice(0, 5).map((d) => (
                  <li key={d.id}>
                    <Link href={`/crm/enquiries/${d.id}`} target="_blank" className="font-medium underline underline-offset-2">
                      {d.leadNo}
                    </Link>{" "}
                    {d.title} <span className="text-sky-800">({d.stageName}, {d.enquiryDate ? formatDate(d.enquiryDate) : formatDate(d.createdAt)})</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs">If it is the same work, open that enquiry. For new work you can add several items to one enquiry above.</p>
            </div>
          ) : null}

          <Field label="Company name" required error={e.companyName?.message} helper="Up to 200 letters" className={span}>
            {(p) => <Input {...p} {...register("companyName", { onChange: () => { if (picked) detachCompany(); } })} maxLength={200} />}
          </Field>
          {picked && picked.contacts.length ? (
            <div className={cn("flex flex-col gap-1.5", span)}>
              <label htmlFor="contact-pick" className="text-base font-medium">
                Contact person at {picked.name}
              </label>
              <Select value={w.contactId || "new"} onValueChange={(v) => pickContact(v)}>
                <SelectTrigger id="contact-pick" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {picked.contacts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.designation ? `, ${c.designation}` : ""}
                    </SelectItem>
                  ))}
                  <SelectItem value="new">A new contact person</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <Field label="Contact person" required error={e.contactName?.message}>
            {(p) => <Input {...p} {...register("contactName")} maxLength={120} />}
          </Field>
          <Field label="Designation" optional error={e.designation?.message} helper="e.g. Purchase Manager">
            {(p) => <Input {...p} {...register("designation")} maxLength={120} />}
          </Field>
          <Field label="Mobile" required error={e.phone?.message} helper="10 digits, starting with 6, 7, 8 or 9">
            {(p) => (
              <div className="flex min-w-0 items-center rounded-xl border bg-card focus-within:ring-2 focus-within:ring-ring">
                <span className="pl-3 text-muted-foreground">+91</span>
                <Input {...p} type="tel" inputMode="numeric" className="border-0 shadow-none focus-visible:ring-0" {...register("phone")} maxLength={16} />
              </div>
            )}
          </Field>
          <Field label="Email" required error={e.email?.message} helper="e.g. name@company.com">
            {(p) => <Input {...p} type="email" {...register("email")} maxLength={200} />}
          </Field>
          {picked && picked.contacts.length ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="senior-pick" className="text-base font-medium">
                Senior contact <span className="font-normal text-muted-foreground">(upper authority, optional)</span>
              </label>
              <Select value={w.seniorContactId || "none"} onValueChange={(v) => setValue("seniorContactId", v === "none" ? "" : v, dirty)}>
                <SelectTrigger id="senior-pick" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not chosen</SelectItem>
                  {picked.contacts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.isSenior ? " (senior)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <Field label="City" optional error={e.city?.message}>
            {(p) => <Input {...p} {...register("city")} maxLength={80} />}
          </Field>
          <Field label="Company category" optional helper="Used when making them a customer">
            {(p) => (
              <Controller
                control={control}
                name="category"
                render={({ field }) => (
                  <Select value={field.value || "none"} onValueChange={(v) => field.onChange(v === "none" ? "" : v)}>
                    <SelectTrigger {...p} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not known yet</SelectItem>
                      {CATS.map((c) => (
                        <SelectItem key={c} value={c}>
                          {CATEGORY_LABELS[c]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-base font-medium">
              MCCIA member? <span className="font-normal text-muted-foreground">(optional)</span>
            </span>
            <div role="group" aria-label="MCCIA member?" className="flex gap-2">
              {(["yes", "no"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={w.isMcciaMember === v}
                  onClick={() => setValue("isMcciaMember", w.isMcciaMember === v ? "" : v, dirty)}
                  className={cn("inline-flex h-11 min-w-20 items-center justify-center rounded-xl border px-4 font-medium", w.isMcciaMember === v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
                >
                  {v === "yes" ? "Yes" : "No"}
                </button>
              ))}
            </div>
          </div>
          {w.isMcciaMember === "yes" ? (
            <Field label="Membership ID" optional error={e.mcciaMembershipId?.message}>
              {(p) => <Input {...p} {...register("mcciaMembershipId")} maxLength={60} />}
            </Field>
          ) : null}
        </div>
      </Card>

      {/* Card 3: Notes */}
      <Card title="Notes" icon={<NotebookPen className="size-5" />}>
        <Field label="Details of the enquiry" optional helper="e.g. Needs parts in ABS-like resin, drawings to follow by email (up to 5,000 letters)">
          {(p) => <Textarea {...p} rows={5} {...register("notes")} maxLength={5000} />}
        </Field>
      </Card>

      {formError ? (
        <p role="alert" className="rounded-xl border border-destructive/50 bg-destructive/5 px-4 py-3 text-sm font-medium text-destructive">
          {formError}
        </p>
      ) : null}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t bg-card/95 px-1 py-3 backdrop-blur">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />}
          {mode === "create" ? "Save enquiry" : "Save changes"}
        </Button>
      </div>
    </form>
    </>
  );
}

function Card({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5">
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold text-primary">
        <span className="grid size-9 place-items-center rounded-lg bg-secondary">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}
