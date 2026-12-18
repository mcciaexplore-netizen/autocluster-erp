/**
 * The poster picture of an event, uploaded in the Events form. The browser makes the picture small first
 * (components/events/poster-picker.tsx) and sends it as a data address ("data:image/jpeg;base64,..."); this checks it on the
 * server before it is kept in the database: only JPEG, PNG or WebP, really that kind of file, and small. Plain functions.
 */

/** The most a stored poster may weigh (the picture's own bytes, not the base64 text). */
export const POSTER_MAX_BYTES = 400 * 1024;

export type PosterChange = { kind: "keep" } | { kind: "remove" } | { kind: "set"; contentType: string; data: string };

/** The address of an uploaded poster on this site (the feed turns it into a full address). `version` changes with every upload so a new picture is not hidden behind an old cached one. */
export const posterPath = (slug: string, version: number | string) => `/api/public/events/${slug}/poster?v=${version}`;
export const isUploadedPoster = (url: string | null | undefined) => !!url && url.startsWith("/api/public/events/");

const SIGNATURES: { type: string; test: (b: Buffer) => boolean }[] = [
  { type: "image/jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: "image/webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

/** What the form sent: "" = leave the poster as it is, "remove" = take the uploaded picture away, or the new picture as a data address. */
export function parsePosterInput(input: string | null | undefined): { ok: true; change: PosterChange } | { ok: false; message: string } {
  const s = (input ?? "").trim();
  if (s === "") return { ok: true, change: { kind: "keep" } };
  if (s === "remove") return { ok: true, change: { kind: "remove" } };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  if (!m) return { ok: false, message: "The poster must be a JPEG, PNG or WebP picture." };
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length === 0) return { ok: false, message: "The poster picture is empty." };
  if (bytes.length > POSTER_MAX_BYTES) return { ok: false, message: "The poster picture is too large. Choose a smaller one." };
  const sig = SIGNATURES.find((x) => x.type === m[1]);
  if (!sig || !sig.test(bytes)) return { ok: false, message: "That file is not a real JPEG, PNG or WebP picture." };
  return { ok: true, change: { kind: "set", contentType: m[1], data: m[2] } };
}
