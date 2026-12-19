import { describe, expect, it } from "vitest";
import {
  POSTER_H,
  POSTER_W,
  fillFrame,
  fillZoom,
  initialAdjust,
  layout,
  maxZoom,
  normalise,
  panBy,
  showsBackground,
  sliderFromZoom,
  wholePicture,
  zoomFromSlider,
  zoomTo,
} from "./poster-adjust";

const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe("poster adjust: where the picture sits in the 16:9 frame", () => {
  it("a 16:9 picture fills the frame exactly and needs no background", () => {
    const r = layout(1920, 1080, wholePicture());
    expect([r.x, r.y, r.w, r.h]).toEqual([0, 0, POSTER_W, POSTER_H]);
    expect(showsBackground(1920, 1080, wholePicture())).toBe(false);
    near(fillZoom(1920, 1080), 1);
  });

  it("a tall poster shown whole is centred with bars at the sides", () => {
    const r = layout(600, 900, wholePicture());
    near(r.h, POSTER_H);
    near(r.w, 480);
    near(r.x, 400);
    near(r.y, 0);
    expect(showsBackground(600, 900, wholePicture())).toBe(true);
  });

  it("a tall poster made to fill the frame covers it and is cut top and bottom", () => {
    const a = fillFrame(600, 900);
    const r = layout(600, 900, a);
    near(r.w, POSTER_W);
    near(r.h, 1920);
    near(r.y, -600); // centred: 600 cut above, 600 below
    expect(showsBackground(600, 900, a)).toBe(false);
  });

  it("a wide picture shown whole has bars above and below", () => {
    const r = layout(2000, 500, wholePicture());
    near(r.w, POSTER_W);
    near(r.h, 320);
    near(r.y, 200);
    expect(showsBackground(2000, 500, wholePicture())).toBe(true);
  });

  it("starts wide pictures filled and the others whole, so nothing is cut unless staff choose it", () => {
    expect(initialAdjust(1920, 1080).zoom).toBeCloseTo(1, 6);
    expect(initialAdjust(1600, 900).zoom).toBeCloseTo(1, 6);
    expect(initialAdjust(600, 900)).toEqual({ zoom: 1, cx: 0.5, cy: 0.5 });
    expect(initialAdjust(1000, 1000).zoom).toBe(1);
    expect(initialAdjust(3000, 1500).zoom).toBeGreaterThan(1); // 2:1 is wide: filled (a little cut at the sides)
    near(initialAdjust(3000, 1500).zoom, fillZoom(3000, 1500));
  });
});

describe("poster adjust: moving and zooming", () => {
  it("never leaves a gap while the picture is larger than the frame", () => {
    let a = fillFrame(600, 900);
    for (const [dx, dy] of [[500, 9999], [-9999, -9999], [30, -40], [0, 5000]]) {
      a = panBy(600, 900, a, dx, dy);
      const r = layout(600, 900, a);
      expect(r.x).toBeLessThanOrEqual(1e-9);
      expect(r.y).toBeLessThanOrEqual(1e-9);
      expect(r.x + r.w).toBeGreaterThanOrEqual(POSTER_W - 1e-9);
      expect(r.y + r.h).toBeGreaterThanOrEqual(POSTER_H - 1e-9);
    }
  });

  it("dragging moves the picture by the amount dragged, up to the edge", () => {
    const a = fillFrame(600, 900); // y starts at -600, may go from -1200 to 0
    near(layout(600, 900, panBy(600, 900, a, 0, 100)).y, -500);
    near(layout(600, 900, panBy(600, 900, a, 0, -100)).y, -700);
    near(layout(600, 900, panBy(600, 900, a, 0, 5000)).y, 0);
    near(layout(600, 900, panBy(600, 900, a, 0, -5000)).y, -1200);
  });

  it("a picture that is smaller than the frame on one side cannot be dragged along that side", () => {
    const a = wholePicture();
    const moved = panBy(600, 900, a, 300, 0);
    near(layout(600, 900, moved).x, 400);
  });

  it("zooming keeps the part of the picture at the middle of the frame in the middle", () => {
    const iw = 3000;
    const ih = 2000;
    let a = zoomTo(iw, ih, fillFrame(iw, ih), fillZoom(iw, ih) * 2);
    a = panBy(iw, ih, a, -250, 60); // look at a part off to one side
    const mid = (adj: ReturnType<typeof wholePicture>) => {
      const r = layout(iw, ih, adj);
      return [(POSTER_W / 2 - r.x) / r.w, (POSTER_H / 2 - r.y) / r.h];
    };
    const before = mid(a);
    const zoomed = zoomTo(iw, ih, a, a.zoom * 1.8);
    const after = mid(zoomed);
    near(after[0], before[0]);
    near(after[1], before[1]);
    expect(zoomed.zoom).toBeGreaterThan(a.zoom);
  });

  it("zooming all the way out shows the whole picture centred again", () => {
    const a = zoomTo(600, 900, panBy(600, 900, fillFrame(600, 900), 0, 300), 1);
    expect(a.zoom).toBe(1);
    near(layout(600, 900, a).x, 400);
    near(layout(600, 900, a).y, 0);
  });

  it("keeps the zoom between whole picture and four times past 'fills the frame'", () => {
    expect(normalise(600, 900, { zoom: 0.2, cx: 0.5, cy: 0.5 }).zoom).toBe(1);
    expect(normalise(600, 900, { zoom: 999, cx: 0.5, cy: 0.5 }).zoom).toBeCloseTo(maxZoom(600, 900), 6);
    expect(normalise(600, 900, { zoom: Number.NaN, cx: 0.5, cy: 0.5 }).zoom).toBe(1);
    near(maxZoom(600, 900), fillZoom(600, 900) * 4);
  });

  it("the zoom slider maps evenly from 'whole picture' to the largest zoom and back", () => {
    near(sliderFromZoom(600, 900, 1), 0);
    near(sliderFromZoom(600, 900, maxZoom(600, 900)), 1);
    near(zoomFromSlider(600, 900, 0), 1);
    near(zoomFromSlider(600, 900, 1), maxZoom(600, 900));
    for (const t of [0.1, 0.37, 0.5, 0.9]) near(sliderFromZoom(600, 900, zoomFromSlider(600, 900, t)), t);
  });
});
