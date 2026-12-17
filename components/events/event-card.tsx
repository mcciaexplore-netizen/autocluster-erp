import { CalendarDays, MapPin, Star } from "lucide-react";
import Link from "next/link";
import type { PublicEvent } from "@/lib/events/rules";
import { cn } from "@/lib/utils";

/**
 * One event's card, laid out like the cards on the MCCIA website's Events page: the poster on top, the title, the
 * program tag, then the date, the time, the place and the fee. The website's Events page and the "How it looks on the
 * website" preview in the Register / Change event form both draw this, so what staff see while typing is what visitors get.
 * `href`: where the card leads (the event's own page); none in the preview.
 */
export function EventCard({ event: e, href }: { event: PublicEvent; href?: string | null }) {
  const cancelled = e.status === "cancelled";
  const body = (
    <>
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-gradient-to-br from-sky-100 via-sky-50 to-emerald-100">
        {e.posterUrl ? (
          // The poster is any web address staff gave (or a picture uploaded in the ERP), so it is not one of the sites next/image is set up for.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={e.posterUrl} alt="" loading="lazy" className={cn("size-full object-cover", cancelled && "opacity-60 grayscale")} />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center text-sky-900/70">
            <CalendarDays className="size-10" aria-hidden />
            <span className="line-clamp-2 text-sm font-medium">{e.category || "Event"}</span>
          </div>
        )}
        {cancelled ? <span className="absolute top-3 left-3 rounded-full bg-destructive px-3 py-1 text-xs font-semibold text-white">Cancelled</span> : null}
        {!cancelled && e.timing === "today" ? <span className="absolute top-3 left-3 rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white">Happening now</span> : null}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <h3 className={cn("line-clamp-3 text-xl leading-snug font-semibold text-teal-800", cancelled && "line-through decoration-1")}>{e.title}</h3>
        {e.category ? (
          <span className="inline-flex w-fit max-w-full items-center gap-2 rounded-full bg-emerald-800 px-4 py-2 text-sm font-semibold text-white shadow-md">
            <Star className="size-4 shrink-0 fill-current" aria-hidden />
            <span className="truncate">{e.category}</span>
          </span>
        ) : null}
        <div className="mt-auto flex flex-col gap-1 pt-2 text-slate-600">
          <p className="min-h-6 text-base font-semibold">{e.cardDate || <span className="font-normal text-slate-400">Date</span>}</p>
          <p className="min-h-5 text-sm font-semibold text-slate-500">{e.cardTime}</p>
        </div>
        <div className="flex items-center justify-between gap-3 text-slate-700">
          <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
            {e.cardPlace ? (
              <>
                <MapPin className="size-4 shrink-0 text-emerald-700" aria-hidden />
                <span className="truncate">{e.cardPlace}</span>
              </>
            ) : null}
          </p>
          {e.priceLabel ? <p className={cn("shrink-0 text-base font-bold", e.price === 0 ? "text-blue-700" : "text-slate-700")}>{e.priceLabel}</p> : null}
        </div>
      </div>
    </>
  );
  const shell = "flex h-full flex-col overflow-hidden rounded-xl border bg-white shadow-[0_4px_18px_rgba(14,70,110,0.12)]";
  return href ? (
    <Link href={href} id={e.slug} className={cn(shell, "scroll-mt-6 transition-shadow hover:shadow-[0_6px_24px_rgba(14,70,110,0.22)] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none")}>
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  );
}
