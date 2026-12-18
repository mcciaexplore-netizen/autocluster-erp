/**
 * Pixel size of a PNG or JPEG (pure), read from the file's own header. The email shows the organisation's
 * logo inside a fixed box (160 x 38, the original's size); knowing the real size lets the logo keep its
 * proportions in that box instead of being stretched.
 */

export type ImageSize = { width: number; height: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height in pixels, or null when the bytes are not a readable PNG / JPEG. */
export function imageSize(data: Uint8Array, format: "png" | "jpg"): ImageSize | null {
  return format === "png" ? pngSize(data) : jpegSize(data);
}

function pngSize(data: Uint8Array): ImageSize | null {
  if (data.length < 24 || !PNG_SIGNATURE.every((byte, index) => data[index] === byte)) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegSize(data: Uint8Array): ImageSize | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null;
    let marker = data[offset + 1];
    // Padding: any number of 0xFF fill bytes may precede a marker.
    while (marker === 0xff && offset + 2 < data.length) {
      offset += 1;
      marker = data[offset + 1];
    }
    offset += 2;
    // Markers without a length: start/end of image, restart markers, TEM.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) return null;
    if (offset + 2 > data.length) return null;
    const length = view.getUint16(offset);
    // Start-of-frame markers (not DHT 0xC4, JPG 0xC8, DAC 0xCC) carry the size.
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (offset + 7 > data.length) return null;
      const height = view.getUint16(offset + 3);
      const width = view.getUint16(offset + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (length < 2) return null;
    offset += length;
  }
  return null;
}

/** The logo's size inside the email's box (default 160 x 38, the original's size): as large as fits, same proportions, whole pixels. */
export function fitLogo(size: ImageSize | null, box: ImageSize = { width: 160, height: 38 }): ImageSize {
  if (!size) return box;
  const scale = Math.min(box.width / size.width, box.height / size.height);
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}
