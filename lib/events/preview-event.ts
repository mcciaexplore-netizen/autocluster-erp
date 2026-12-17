/**
 * The event as the website will word it, built from what is typed in the Register / Change event form (nothing saved yet).
 * It feeds the page editor's templates, so they follow the form while the person types.
 * Plain functions, safe in the browser.
 */
import { cardDateLabel, cardPlaceLabel, cardTimeLabel, dateRangeLabel, placeLabel, priceFromForm, priceLabel, timeRangeLabel, type PublicEvent } from "@/lib/events/rules";
import { isRealDate, type EventFormValues } from "@/lib/validation/events";

export type PreviewFields = Pick<
  EventFormValues,
  "title" | "category" | "summary" | "description" | "startDate" | "endDate" | "startTime" | "endTime" | "venue" | "address" | "posterUrl" | "registrationUrl" | "feeKind" | "feeAmount"
>;

const orNull = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

/** `poster`: the picture to show on the card (a picture chosen or uploaded), which wins over the typed poster link. */
export function previewEventFromForm(v: PreviewFields, id: string, poster: string | null = null): PublicEvent {
  const start = isRealDate(v.startDate ?? "") ? v.startDate : "";
  const end = start && v.endDate && isRealDate(v.endDate) && v.endDate >= start ? v.endDate : start;
  const venue = orNull(v.venue);
  const address = orNull(v.address);
  const price = priceFromForm(v.feeKind, v.feeAmount);
  const typedLink = orNull(v.posterUrl);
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
    posterUrl: poster ?? typedLink,
    registrationUrl: orNull(v.registrationUrl),
    price,
    status: "scheduled",
    timing: "upcoming",
    dateLabel: start ? dateRangeLabel(start, end) : "",
    timeLabel: timeRangeLabel(v.startTime, v.endTime),
    placeLabel: placeLabel({ venue, address }),
    priceLabel: priceLabel(price),
    cardDate: start ? cardDateLabel(start, end) : "",
    cardTime: cardTimeLabel(v.startTime, v.endTime),
    cardPlace: cardPlaceLabel({ venue, address }),
  };
}
