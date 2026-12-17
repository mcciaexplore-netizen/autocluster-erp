/** A moment as "17 Dec 2026, 2:05 pm" in India time. Plain Intl, no locale surprises: same text on the server and in the browser. */
export function whenLabel(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
  const parts = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${date}, ${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`;
}
