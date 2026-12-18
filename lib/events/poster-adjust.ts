/**
 * Placing an event's photo inside the website card's frame. The card shows its photo in a 16:9 frame, so a stored poster is made
 * exactly 1280 x 720 and staff choose what shows: move the picture, zoom it, or show the whole picture with a plain background
 * around it. Plain functions (no browser needed), used by components/events/poster-adjuster.tsx and tested in poster-adjust.test.ts.
 *
 * Everything is in "frame units": the frame is POSTER_W x POSTER_H units; the preview just scales it.
 */

export const POSTER_W = 1280;
export const POSTER_H = 720;

/** A picture's place in the frame: zoom 1 = the whole picture just fits inside; (cx, cy) = where the picture's centre is, as a fraction of the frame (0.5 = centred). */
export interface PosterAdjust {
  zoom: number;
  cx: number;
  cy: number;
}

/** Colours for the bars that show round a picture that does not fill the frame. */
export const POSTER_BACKGROUNDS = [
  { name: "White", value: "#ffffff" },
  { name: "Light blue", value: "#F1F8FC" },
  { name: "Dark", value: "#0f172a" },
  { name: "Teal", value: "#00567A" },
] as const;
export const DEFAULT_POSTER_BACKGROUND = POSTER_BACKGROUNDS[0].value;

/** How far past "fills the frame" staff may zoom in. */
const EXTRA_ZOOM = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The scale at which the whole picture just fits in the frame. */
const fitScale = (iw: number, ih: number) => Math.min(POSTER_W / iw, POSTER_H / ih);
const coverScale = (iw: number, ih: number) => Math.max(POSTER_W / iw, POSTER_H / ih);

/** The zoom at which the picture just fills the frame (1 for a picture that is already 16:9). */
export const fillZoom = (iw: number, ih: number) => coverScale(iw, ih) / fitScale(iw, ih);
export const maxZoom = (iw: number, ih: number) => fillZoom(iw, ih) * EXTRA_ZOOM;

/** Where one axis of the picture starts: centred when it is smaller than the frame, else kept so it always covers the frame. */
function place(size: number, frame: number, centre: number): number {
  if (size <= frame) return (frame - size) / 2;
  return clamp(centre * frame - size / 2, frame - size, 0);
}
const centreOf = (size: number, frame: number, start: number) => (size <= frame ? 0.5 : (start + size / 2) / frame);

/** The rectangle (frame units) the picture is drawn into. */
export function layout(iw: number, ih: number, a: PosterAdjust): { x: number; y: number; w: number; h: number } {
  const scale = fitScale(iw, ih) * clamp(a.zoom, 1, maxZoom(iw, ih));
  const w = iw * scale;
  const h = ih * scale;
  return { x: place(w, POSTER_W, a.cx), y: place(h, POSTER_H, a.cy), w, h };
}

/** The same placement with the zoom and the position brought inside what is allowed (so the picture never leaves a gap it should cover). */
export function normalise(iw: number, ih: number, a: PosterAdjust): PosterAdjust {
  const zoom = clamp(Number.isFinite(a.zoom) ? a.zoom : 1, 1, maxZoom(iw, ih));
  const r = layout(iw, ih, { ...a, zoom });
  return { zoom, cx: centreOf(r.w, POSTER_W, r.x), cy: centreOf(r.h, POSTER_H, r.y) };
}

/** Where a new picture starts: wide pictures fill the card; others show whole (nothing cut) until staff choose otherwise. */
export function initialAdjust(iw: number, ih: number): PosterAdjust {
  return { zoom: iw / ih >= 1.6 ? fillZoom(iw, ih) : 1, cx: 0.5, cy: 0.5 };
}

/** Moves the picture by (dx, dy) frame units (dragging). */
export function panBy(iw: number, ih: number, a: PosterAdjust, dx: number, dy: number): PosterAdjust {
  const r = layout(iw, ih, a);
  return normalise(iw, ih, { zoom: a.zoom, cx: centreOf(r.w, POSTER_W, r.x + dx), cy: centreOf(r.h, POSTER_H, r.y + dy) });
}

/** Changes the zoom, keeping the part of the picture that is at the middle of the frame where it is. */
export function zoomTo(iw: number, ih: number, a: PosterAdjust, zoom: number): PosterAdjust {
  const before = layout(iw, ih, a);
  const u = (POSTER_W / 2 - before.x) / before.w; // the picture's point (0..1) at the frame's middle
  const v = (POSTER_H / 2 - before.y) / before.h;
  const z = clamp(zoom, 1, maxZoom(iw, ih));
  const scale = fitScale(iw, ih) * z;
  const w = iw * scale;
  const h = ih * scale;
  return normalise(iw, ih, { zoom: z, cx: centreOf(w, POSTER_W, POSTER_W / 2 - u * w), cy: centreOf(h, POSTER_H, POSTER_H / 2 - v * h) });
}

/** The picture shown whole and centred, or filling the frame and centred. */
export const wholePicture = (): PosterAdjust => ({ zoom: 1, cx: 0.5, cy: 0.5 });
export const fillFrame = (iw: number, ih: number): PosterAdjust => ({ zoom: fillZoom(iw, ih), cx: 0.5, cy: 0.5 });

/** True when the picture does not cover the whole frame, so the background shows round it. */
export function showsBackground(iw: number, ih: number, a: PosterAdjust): boolean {
  const r = layout(iw, ih, a);
  return r.w < POSTER_W - 0.5 || r.h < POSTER_H - 0.5;
}

/** The zoom slider runs 0 to 1 and zooms evenly (each step is the same percentage), from "whole picture" to the largest zoom. */
export const sliderFromZoom = (iw: number, ih: number, zoom: number) => clamp(Math.log(clamp(zoom, 1, maxZoom(iw, ih))) / Math.log(maxZoom(iw, ih)), 0, 1);
export const zoomFromSlider = (iw: number, ih: number, t: number) => Math.pow(maxZoom(iw, ih), clamp(t, 0, 1));
