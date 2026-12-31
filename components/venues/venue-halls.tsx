"use client";

import { CalendarDays, Globe, Loader2, Pencil, Plus, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveHallAction } from "@/lib/actions/venues";
import { parseRupees } from "@/lib/money-input";
import { formatINRShort } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { HALL_PHOTO_BY_SLUG } from "@/lib/venues/hall-photos";
import { rupeesText } from "@/lib/venues/rules";
import type { VenueHallRow, VenueHalls } from "@/lib/venues-data";
import { applyPhotoChange, HallPhoto, HallPhotoPicker, type PhotoChange } from "./hall-photo";
import { typedNumber } from "@/lib/quotes/strict-number";

export function VenueHallsView({ data }: { data: VenueHalls }) {
  const [editing, setEditing] = useState<VenueHallRow | "new" | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {data.canEdit ? (
        <div>
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden /> Add hall
          </Button>
        </div>
      ) : null}
      <ul className="grid gap-4 md:grid-cols-2">
        {data.halls.map((h) => (
          <li key={h.id} className={cn("flex flex-col overflow-hidden rounded-2xl border bg-card", !h.isActive && "opacity-70")}>
            <HallPhoto src={h.photo} name={h.name} className="aspect-[16/7] w-full border-b" />
            <div className="flex flex-col gap-3 p-5">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold text-primary">{h.name}</h2>
                <p className="text-sm text-muted-foreground">{[h.capacity ? `${h.capacity} people` : null, h.area].filter(Boolean).join(" · ") || "No capacity given"}</p>
              </div>
              {data.canEdit ? (
                <Button variant="outline" size="sm" onClick={() => setEditing(h)} aria-label={`Change ${h.name}`}>
                  <Pencil aria-hidden /> Change
                </Button>
              ) : null}
            </div>
            <p className="text-base">{priceLine(h)}</p>
            <ul className="flex flex-wrap gap-2 text-sm">
              <Chip on={h.isActive} yes="Active" no="Not active" />
              <Chip on={h.showOnWebsite} yes="On the website" no="Not on the website" icon={<Globe className="size-3.5" aria-hidden />} />
              {h.pencilAllowed ? <Chip on yes="Pencil booking allowed" no="" /> : null}
              {h.partOfHallId ? <Chip on yes={`Part of the ${data.halls.find((x) => x.id === h.partOfHallId)?.name ?? "a bigger hall"}`} no="" /> : null}
              {h.securityDepositPaise ? <Chip on yes={`Security deposit ${formatINRShort(h.securityDepositPaise)}`} no="" /> : null}
              <Chip on yes={`GST ${h.gstPct}%`} no="" />
            </ul>
            {h.rateNote ? <p className="text-sm text-muted-foreground">{h.rateNote}</p> : null}
            <Link href={`/venues/calendar?hall=${h.slug}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
              <CalendarDays className="size-4" aria-hidden /> Calendar
            </Link>
            </div>
          </li>
        ))}
      </ul>
      {editing ? <HallSheet key={editing === "new" ? "new" : editing.id} hall={editing === "new" ? null : editing} halls={data.halls} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function priceLine(h: VenueHallRow) {
  if (h.pricingMode === "hourly") return `By duration: ${h.hourlyTiers.map((t) => `${t.hours} h ${formatINRShort(t.pricePaise)}`).join(", ")} (whole date taken)`;
  const exhibition = h.exhibitionDayPricePaise != null ? `; exhibition rate ${formatINRShort(h.exhibitionDayPricePaise)}` : "";
  if (h.hallType === "exhibition") return `Event day ${formatINRShort(h.dayPricePaise)}${exhibition}, set-up day ${formatINRShort(h.setupDayPricePaise)} (one before and after each event)`;
  return `Day rate ${formatINRShort(h.dayPricePaise)}${exhibition}`;
}

function Chip({ on, yes, no, icon }: { on: boolean; yes: string; no: string; icon?: React.ReactNode }) {
  return <li className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5", on ? "bg-secondary" : "text-muted-foreground")}>{icon}{on ? yes : no}</li>;
}

const EMPTY = {
  slug: "",
  name: "",
  capacity: "",
  area: "",
  description: "",
  layouts: "",
  amenities: "",
  hallType: "standard" as "standard" | "exhibition",
  pricingMode: "day" as "day" | "hourly",
  dayPrice: "",
  exhibitionPrice: "",
  setupDayPrice: "",
  tiers: [{ hours: "4", price: "" }],
  openFrom: "08:00",
  openTo: "20:00",
  gstPct: "18",
  securityDeposit: "0",
  pencilAllowed: true,
  partOfHallId: "",
  showOnWebsite: false,
  isActive: true,
  rateNote: "",
};
type Form = typeof EMPTY;

const toForm = (h: VenueHallRow): Form => ({
  slug: h.slug,
  name: h.name,
  capacity: h.capacity ? String(h.capacity) : "",
  area: h.area ?? "",
  description: h.description ?? "",
  layouts: h.layouts.join(", "),
  amenities: h.amenities.join(", "),
  hallType: h.hallType === "exhibition" ? "exhibition" : "standard",
  pricingMode: h.pricingMode === "hourly" ? "hourly" : "day",
  dayPrice: rupeesText(h.dayPricePaise),
  exhibitionPrice: rupeesText(h.exhibitionDayPricePaise),
  setupDayPrice: rupeesText(h.setupDayPricePaise),
  tiers: h.hourlyTiers.length ? h.hourlyTiers.map((t) => ({ hours: String(t.hours), price: rupeesText(t.pricePaise) })) : EMPTY.tiers,
  openFrom: h.openFrom,
  openTo: h.openTo,
  gstPct: String(h.gstPct),
  securityDeposit: rupeesText(h.securityDepositPaise),
  pencilAllowed: h.pencilAllowed,
  partOfHallId: h.partOfHallId ?? "",
  showOnWebsite: h.showOnWebsite,
  isActive: h.isActive,
  rateNote: h.rateNote ?? "",
});

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const slugFrom = (name: string) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const NOT_PART = "none";

function HallSheet({ hall, halls, onClose }: { hall: VenueHallRow | null; halls: VenueHallRow[]; onClose: () => void }) {
  // Only a hall that isn't itself part of another, and not this hall, can be the bigger hall.
  const bigger = halls.filter((h) => h.id !== hall?.id && !h.partOfHallId);
  const hasParts = !!hall && halls.some((h) => h.partOfHallId === hall.id);
  const router = useRouter();
  const initial = hall ? toForm(hall) : EMPTY;
  const [f, setF] = useState<Form>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<PhotoChange>({ kind: "none" });
  const [saving, start] = useTransition();
  const dirty = JSON.stringify(f) !== JSON.stringify(initial) || photo.kind !== "none";
  useUnsavedChangesWarning(dirty);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const money = (key: string, text: string, required: boolean, errs: Record<string, string>) => {
    if (!text.trim()) {
      if (required) errs[key] = "Please enter the amount.";
      return null;
    }
    const p = parseRupees(text);
    if (p == null) errs[key] = "Enter rupees, e.g. 2,20,000.";
    return p;
  };

  const save = () => {
    const errs: Record<string, string> = {};
    const day = f.pricingMode === "day";
    const exhibition = f.hallType === "exhibition";
    const dayPricePaise = day ? money("dayPrice", f.dayPrice, true, errs) : null;
    const exhibitionDayPricePaise = day ? money("exhibitionPrice", f.exhibitionPrice, false, errs) : null;
    const setupDayPricePaise = exhibition ? money("setupDayPrice", f.setupDayPrice, true, errs) : null;
    const securityDepositPaise = money("securityDeposit", f.securityDeposit || "0", true, errs) ?? 0;
    const hourlyTiers = !day
      ? f.tiers.map((t, i) => {
          const hours = typedNumber(t.hours);
          if (!Number.isInteger(hours) || hours < 1 || hours > 24) errs[`tier-${i}`] = "Hours: a whole number from 1 to 24.";
          return { hours, pricePaise: money(`tier-${i}`, t.price, true, errs) ?? 0 };
        })
      : [];
    const capacity = f.capacity.trim() ? typedNumber(f.capacity) : null;
    if (capacity != null && (!Number.isInteger(capacity) || capacity < 1)) errs.capacity = "Enter the number of people, e.g. 175.";
    const gstPct = typedNumber(f.gstPct, 2);
    if (!Number.isFinite(gstPct) || gstPct < 0 || gstPct > 28) errs.gstPct = "GST is 0 to 28%.";
    setErrors(errs);
    if (Object.keys(errs).length) return void toast.error("Some details need a second look.");
    start(async () => {
      const r = await saveHallAction({
        id: hall?.id ?? null,
        slug: f.slug.trim() || slugFrom(f.name),
        name: f.name,
        capacity,
        area: f.area,
        description: f.description,
        layouts: list(f.layouts),
        amenities: list(f.amenities),
        hallType: f.hallType,
        pricingMode: exhibition ? "day" : f.pricingMode,
        dayPricePaise,
        exhibitionDayPricePaise,
        setupDayPricePaise,
        hourlyTiers,
        openFrom: f.openFrom,
        openTo: f.openTo,
        gstPct,
        securityDepositPaise,
        pencilAllowed: f.pencilAllowed,
        partOfHallId: f.partOfHallId || null,
        showOnWebsite: f.showOnWebsite,
        isActive: f.isActive,
        rateNote: f.rateNote,
      });
      if (!r.ok) return void toast.error(r.message);
      // The hall is saved first; the photo follows (a hall that is new has an id only now).
      const photoProblem = await applyPhotoChange(r.id, photo);
      if (photoProblem) {
        toast.success(hall ? "Hall saved." : "Hall added.");
        toast.error(`${photoProblem} Open the hall again to add the photo.`);
      } else toast.success(hall ? "Hall saved." : "Hall added.");
      onClose();
      router.refresh();
    });
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b p-5 pr-12">
          <SheetTitle className="text-xl">{hall ? `Change ${hall.name}` : "Add a hall"}</SheetTitle>
          <SheetDescription>What booking needs, and a photo. Long descriptions stay on the website.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 p-5">
          <HallPhotoPicker name={f.name} current={hall?.photo ?? null} hasUpload={!!hall?.hasUpload} hasWebsitePhoto={!!HALL_PHOTO_BY_SLUG[f.slug || slugFrom(f.name)] || !!(hall && HALL_PHOTO_BY_SLUG[hall.slug])} change={photo} onChange={setPhoto} />
          <Field label="Name" required error={errors.name}>
            {(p) => <Input {...p} value={f.name} onChange={(e) => set({ name: e.target.value, ...(hall ? {} : { slug: slugFrom(e.target.value) }) })} maxLength={80} />}
          </Field>
          <Field label="Web address name" required helper="The same name the website uses, e.g. meeting-room-1. Changing it breaks the website's link to this hall.">
            {(p) => <Input {...p} value={f.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} maxLength={60} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Capacity (people)" optional error={errors.capacity}>
              {(p) => (
                <div className="relative">
                  <Users className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input {...p} className="pl-9" inputMode="numeric" value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} />
                </div>
              )}
            </Field>
            <Field label="Size" optional helper="e.g. about 1,000 sq m">
              {(p) => <Input {...p} value={f.area} onChange={(e) => set({ area: e.target.value })} maxLength={60} />}
            </Field>
          </div>
          <Field label="Short description" optional>
            {(p) => <Textarea {...p} rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} maxLength={1000} />}
          </Field>
          <Field label="Layouts" optional helper="Separate with commas, e.g. Theatre, Classroom">
            {(p) => <Input {...p} value={f.layouts} onChange={(e) => set({ layouts: e.target.value })} />}
          </Field>
          <Field label="Amenities" optional helper="Separate with commas, e.g. Air conditioning, Projector">
            {(p) => <Input {...p} value={f.amenities} onChange={(e) => set({ amenities: e.target.value })} />}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Kind of hall" helper={f.hallType === "exhibition" ? "Blocks and charges one set-up day before and after each event." : "Charged only for the booked date."}>
              {(p) => (
                <Select value={f.hallType} onValueChange={(v) => set({ hallType: v as Form["hallType"], ...(v === "exhibition" ? { pricingMode: "day" } : {}) })}>
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="exhibition">Exhibition (set-up days)</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Priced" helper={f.pricingMode === "hourly" ? "By duration; a booking still takes the whole date." : undefined}>
              {(p) => (
                <Select value={f.pricingMode} onValueChange={(v) => set({ pricingMode: v as Form["pricingMode"] })} disabled={f.hallType === "exhibition"}>
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="day">By the day</SelectItem>
                    <SelectItem value="hourly">By duration (hours)</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
          </div>

          {f.pricingMode === "day" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={f.hallType === "exhibition" ? "Event-day rate (₹)" : "Day rate (₹)"} required error={errors.dayPrice}>
                {(p) => <Input {...p} inputMode="decimal" value={f.dayPrice} onChange={(e) => set({ dayPrice: e.target.value })} />}
              </Field>
              {f.hallType === "exhibition" ? (
                <Field label="Set-up day rate (₹)" required error={errors.setupDayPrice}>
                  {(p) => <Input {...p} inputMode="decimal" value={f.setupDayPrice} onChange={(e) => set({ setupDayPrice: e.target.value })} />}
                </Field>
              ) : null}
              <Field label="Exhibition day rate (₹)" optional helper="Leave empty if the hall has one rate only. With a rate here, staff choose Standard or Exhibition when they make a booking; the website always uses the day rate." error={errors.exhibitionPrice}>
                {(p) => <Input {...p} inputMode="decimal" value={f.exhibitionPrice} onChange={(e) => set({ exhibitionPrice: e.target.value })} />}
              </Field>
            </div>
          ) : (
            <fieldset className="flex flex-col gap-3 rounded-xl border p-3">
              <legend className="px-1 text-base font-medium">Durations and prices</legend>
              {f.tiers.map((t, i) => (
                <div key={i} className="grid grid-cols-[5rem_minmax(0,1fr)_auto] items-start gap-2">
                  <Field label="Hours">
                    {(p) => <Input {...p} inputMode="numeric" value={t.hours} onChange={(e) => set({ tiers: f.tiers.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)) })} />}
                  </Field>
                  <Field label="Price (₹)" error={errors[`tier-${i}`]}>
                    {(p) => <Input {...p} inputMode="decimal" value={t.price} onChange={(e) => set({ tiers: f.tiers.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)) })} />}
                  </Field>
                  <Button type="button" variant="ghost" size="icon" className="mt-7" aria-label="Remove this duration" disabled={f.tiers.length === 1} onClick={() => set({ tiers: f.tiers.filter((_, j) => j !== i) })}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              ))}
              <div>
                <Button type="button" variant="outline" size="sm" disabled={f.tiers.length >= 8} onClick={() => set({ tiers: [...f.tiers, { hours: "", price: "" }] })}>
                  <Plus aria-hidden /> Add a duration
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Earliest start">
                  {(p) => <Input {...p} type="time" value={f.openFrom} onChange={(e) => set({ openFrom: e.target.value })} />}
                </Field>
                <Field label="Latest end">
                  {(p) => <Input {...p} type="time" value={f.openTo} onChange={(e) => set({ openTo: e.target.value })} />}
                </Field>
              </div>
            </fieldset>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="GST (%)" error={errors.gstPct}>
              {(p) => <Input {...p} inputMode="decimal" value={f.gstPct} onChange={(e) => set({ gstPct: e.target.value })} />}
            </Field>
            <Field label="Security deposit (₹)" helper="Refundable; 0 for none." error={errors.securityDeposit}>
              {(p) => <Input {...p} inputMode="decimal" value={f.securityDeposit} onChange={(e) => set({ securityDeposit: e.target.value })} />}
            </Field>
          </div>
          <Field label="Note beside the rates" optional helper="e.g. Rates valid till 31 Mar 2027">
            {(p) => <Input {...p} value={f.rateNote} onChange={(e) => set({ rateNote: e.target.value })} maxLength={120} />}
          </Field>

          <Field
            label="Part of a bigger hall"
            optional
            helper={hasParts ? "Other halls are part of this one, so it can't be part of another hall." : "For a hall that shares a floor, e.g. Hall A and Hall B are part of the Exhibition Centre (Hall A + B). Booking a part takes the bigger hall too; booking the bigger hall takes every part. Two parts can go to different customers on the same day."}
          >
            {(p) => (
              <Select value={f.partOfHallId || NOT_PART} onValueChange={(v) => set({ partOfHallId: v === NOT_PART ? "" : v })} disabled={hasParts}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOT_PART}>Not part of another hall</SelectItem>
                  {bigger.map((h) => (
                    <SelectItem key={h.id} value={h.id}>
                      Part of the {h.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>

          <SwitchRow label="Pencil booking" help="Visitors may hold dates and pay later, or pay a deposit first." checked={f.pencilAllowed} onChange={(v) => set({ pencilAllowed: v })} />
          <SwitchRow label="Show on website" help="Visitors can see and book this hall on the website." checked={f.showOnWebsite} onChange={(v) => set({ showOnWebsite: v })} />
          <SwitchRow label="Active" help="Not active: hidden from the calendar and the website; past bookings stay." checked={f.isActive} onChange={(v) => set({ isActive: v })} />

          <div className="flex gap-2 border-t pt-4">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} {hall ? "Save" : "Add hall"}
            </Button>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SwitchRow({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border p-3">
      <span>
        <span className="block text-base font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{help}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}
