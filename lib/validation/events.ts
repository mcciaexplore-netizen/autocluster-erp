import { z } from "zod";
import { withoutGrouping } from "@/lib/quotes/strict-number";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day written YYYY-MM-DD ("2027-02-30" is not one). */
export function isRealDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** A full web address that starts with https:// (or http://). */
export function isWebAddress(v: string): boolean {
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname.includes(".");
  } catch {
    return false;
  }
}

const text = (label: string, max: number) => z.string().trim().max(max, { message: `Keep ${label} under ${max} characters.` });
const time = z.string().trim().refine((v) => v === "" || TIME.test(v), { message: "Enter the time like 10:00 (24-hour)." });
const link = (label: string) =>
  z
    .string()
    .trim()
    .max(500, { message: `Keep ${label} under 500 characters.` })
    .refine((v) => v === "" || isWebAddress(v), { message: `${label} should be a full web address, e.g. https://example.com/page` });

/** What the Add / Change event form sends. Everything is text (empty = not given), like the other forms. */
export const eventFormSchema = z
  .object({
    title: z.string().trim().min(3, { message: "Please enter the event name, e.g. “Design Expo 2027”." }).max(150, { message: "Keep the event name under 150 characters." }),
    category: text("the type", 60),
    summary: text("the short description", 240),
    description: text("the details", 5000),
    startDate: z.string().refine(isRealDate, { message: "Please choose the event from date." }),
    endDate: z.string().refine((v) => v === "" || isRealDate(v), { message: "Please choose a valid event to date, or leave it empty for a one-day event." }),
    startTime: time,
    endTime: time,
    venue: text("the venue", 150),
    address: text("the address", 300),
    posterUrl: link("The poster link"),
    registrationUrl: link("The registration link"),
    showOnWebsite: z.boolean(),
    /** none = no fee shown on the card, free = "Free", paid = the amount in feeAmount (whole rupees). */
    feeKind: z.enum(["none", "free", "paid"]),
    feeAmount: z.string().trim().max(12),
  })
  .superRefine((v, ctx) => {
    if (v.endDate && isRealDate(v.startDate) && isRealDate(v.endDate) && v.endDate < v.startDate) {
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "The event to date is before the event from date." });
    }
    if (v.endTime && !v.startTime) ctx.addIssue({ code: "custom", path: ["startTime"], message: "Add the start time too, or clear the end time." });
    if (v.feeKind === "paid" && !/^\d{1,7}$/.test((withoutGrouping(v.feeAmount) ?? ""))) {
      ctx.addIssue({ code: "custom", path: ["feeAmount"], message: "Enter the fee in rupees, e.g. 4000 (or choose Free)." });
    }
    if (v.feeKind === "paid" && /^\d{1,7}$/.test((withoutGrouping(v.feeAmount) ?? "")) && Number((withoutGrouping(v.feeAmount) ?? "")) === 0) {
      ctx.addIssue({ code: "custom", path: ["feeAmount"], message: "A fee of 0 is Free. Choose Free instead." });
    }
    const sameDay = !v.endDate || v.endDate === v.startDate;
    if (sameDay && v.startTime && v.endTime && TIME.test(v.startTime) && TIME.test(v.endTime) && v.endTime <= v.startTime) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "The end time should be after the start time." });
    }
  });
export type EventFormValues = z.infer<typeof eventFormSchema>;

export const EMPTY_EVENT_FORM: EventFormValues = {
  title: "",
  category: "",
  summary: "",
  description: "",
  startDate: "",
  endDate: "",
  startTime: "",
  endTime: "",
  venue: "",
  address: "",
  posterUrl: "",
  registrationUrl: "",
  showOnWebsite: true,
  feeKind: "none",
  feeAmount: "",
};

/** Suggestions offered in the "Type" box. Any other word can be typed. */
export const EVENT_CATEGORY_SUGGESTIONS = ["Exhibition", "Workshop", "Seminar", "Training", "Conference", "Webinar", "Networking meet", "Launch", "Open house"];
