import type { PdfLogo } from "./types";

export type ResolvedLogo = { data: Buffer; format: "png" | "jpg" };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((value, index) => bytes[index] === value);

/**
 * The logo as the PDF renderer wants it, or null when there is no usable logo (missing, empty, or not a
 * PNG/JPEG). The real format is read from the file's first bytes, so a mislabelled file cannot crash the
 * renderer; the document then simply prints without a logo, like the original does when its file is missing.
 */
export function resolveLogo(logo: PdfLogo | null | undefined): ResolvedLogo | null {
  if (!logo?.data || logo.data.length < 8) return null;
  const bytes = logo.data;
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (startsWith(data, PNG_SIGNATURE)) return { data, format: "png" };
  if (startsWith(data, JPEG_SIGNATURE)) return { data, format: "jpg" };
  return null;
}
