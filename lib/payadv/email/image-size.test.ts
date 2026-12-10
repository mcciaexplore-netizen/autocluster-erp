import { describe, expect, it } from "vitest";
import { fitLogo, imageSize } from "./image-size";

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** A JPEG with a JFIF header segment, a comment, optional fill bytes, then the frame header. */
function jpeg(width: number, height: number, fill = 0): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  out.push(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00); // APP0, 16 bytes
  out.push(0xff, 0xfe, 0x00, 0x05, 0x61, 0x62, 0x63); // COM, "abc"
  for (let i = 0; i < fill; i++) out.push(0xff);
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01);
  return Uint8Array.from(out);
}

describe("imageSize", () => {
  it("reads a PNG's size from its header", () => {
    expect(imageSize(png(1085, 258), "png")).toEqual({ width: 1085, height: 258 });
  });

  it("reads a JPEG's size from its frame header, skipping other segments and fill bytes", () => {
    expect(imageSize(jpeg(640, 480), "jpg")).toEqual({ width: 640, height: 480 });
    expect(imageSize(jpeg(300, 100, 3), "jpg")).toEqual({ width: 300, height: 100 });
  });

  it("is null for anything that is not that format, is cut short, or has no size", () => {
    expect(imageSize(png(10, 10), "jpg")).toBeNull();
    expect(imageSize(jpeg(10, 10), "png")).toBeNull();
    expect(imageSize(new Uint8Array([1, 2, 3]), "png")).toBeNull();
    expect(imageSize(png(10, 10).slice(0, 20), "png")).toBeNull();
    expect(imageSize(png(0, 10), "png")).toBeNull();
    expect(imageSize(jpeg(10, 10).slice(0, 30), "jpg")).toBeNull();
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), "jpg")).toBeNull();
  });
});

describe("fitLogo", () => {
  it("keeps the original's 160 x 38 for its own 1085 x 258 logo", () => {
    expect(fitLogo({ width: 1085, height: 258 })).toEqual({ width: 160, height: 38 });
  });

  it("keeps the proportions of other logos inside the box", () => {
    expect(fitLogo({ width: 500, height: 500 })).toEqual({ width: 38, height: 38 });
    expect(fitLogo({ width: 1000, height: 100 })).toEqual({ width: 160, height: 16 });
    expect(fitLogo({ width: 80, height: 19 })).toEqual({ width: 160, height: 38 });
  });

  it("uses the box when the size is unknown, and never a zero size", () => {
    expect(fitLogo(null)).toEqual({ width: 160, height: 38 });
    expect(fitLogo({ width: 100000, height: 1 }).height).toBeGreaterThanOrEqual(1);
  });
});
