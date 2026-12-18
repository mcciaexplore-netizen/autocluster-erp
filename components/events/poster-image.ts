/**
 * Browser-side picture work for the event photo: reading a chosen picture, drawing it into the card's 16:9 frame the way staff set it
 * (lib/events/poster-adjust.ts), and saving the result as a small JPEG. Only used in the browser.
 */
import { POSTER_H, POSTER_W, layout, type PosterAdjust } from "@/lib/events/poster-adjust";
import { POSTER_MAX_BYTES } from "@/lib/events/poster";

/** The chosen picture kept at a size that is easy to draw while staff move it: at most 2560 pixels on a side. */
export type WorkImage = { canvas: HTMLCanvasElement; width: number; height: number };

const WORK_MAX_SIDE = 2560;

function fromCanvasSource(src: CanvasImageSource, w: number, h: number): WorkImage {
  const scale = Math.min(1, WORK_MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return { canvas, width: canvas.width, height: canvas.height };
}

/** Reads a picture file (turned the right way up if the camera stored it sideways), or a picture already shown on the page (a data or site address). */
export async function toWorkImage(source: Blob | string): Promise<WorkImage> {
  if (typeof source === "string") {
    const img = new Image();
    img.src = source;
    await img.decode();
    return fromCanvasSource(img, img.naturalWidth, img.naturalHeight);
  }
  const bitmap = await createImageBitmap(source);
  try {
    return fromCanvasSource(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** Draws the picture into a 16:9 frame canvas: the background first, then the picture where `adjust` puts it. */
export function drawPoster(ctx: CanvasRenderingContext2D, work: WorkImage, adjust: PosterAdjust, background: string) {
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = background; // also stops a PNG with see-through parts turning black as JPEG
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  const r = layout(work.width, work.height, adjust);
  ctx.drawImage(work.canvas, r.x, r.y, r.w, r.h);
}

/** The finished poster: 1280 x 720, JPEG, under the poster size limit, as a data address. */
export function exportPoster(work: WorkImage, adjust: PosterAdjust, background: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  drawPoster(ctx, work, adjust, background);
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5, 0.4]) {
    const url = canvas.toDataURL("image/jpeg", q);
    // base64 text is 4/3 of the picture's own size
    if ((url.length - url.indexOf(",") - 1) * 0.75 <= POSTER_MAX_BYTES) return url;
  }
  throw new Error("too large");
}
