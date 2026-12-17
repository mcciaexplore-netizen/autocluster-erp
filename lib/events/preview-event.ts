/**
 * The event as the website will word it, built from what is typed in the Register / Change event form (nothing saved yet).
 * It feeds the page editor's templates, so they follow the form while the person types.
 * Plain functions, safe in the browser.
 */
import { dateRangeLabel, placeLabel, timeRangeLabel, type PublicEvent } from "@/lib/events/rules";
import { isRealDate, type EventFormValues } from "@/lib/validation/events";

export type PreviewFields = Pick<
  EventFormValues,
  "title" | "category" | "summary" | "description" | "startDate" | "endDate" | "startTime" | "endTime" | "venue" | "address" | "posterUrl" | "registrationUrl"
>;

const orNull = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

export function previewEventFromForm(v: PreviewFields, id: string): PublicEvent {
  const start = isRealDate(v.startDate ?? "") ? v.startDate : "";
  const end = start && v.endDate && isRealDate(v.endDate) && v.endDate >= start ? v.endDate : start;
  const venue = orNull(v.venue);
  const address = orNull(v.address);
  return {
    id,
    slug: "preview",
    title: (v.title ?? "").trim() || "Your event name",
    category: orNull(v.category),
    summary: orNull(v.summary),
    description: orNull(v.description),
    startDate: start,
    endDate: end,
    startTime: orNull(v.startTime),
    endTime: orNull(v.endTime),
    venue,
    address,
    posterUrl: orNull(v.posterUrl),
    registrationUrl: orNull(v.registrationUrl),
    status: "scheduled",
    timing: "upcoming",
    dateLabel: start ? dateRangeLabel(start, end) : "",
    timeLabel: timeRangeLabel(v.startTime, v.endTime),
    placeLabel: placeLabel({ venue, address }),
  };
}
