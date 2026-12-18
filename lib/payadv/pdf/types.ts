/**
 * Payment Desk PDFs: the organisation block shared by every document.
 *
 * Nothing in the documents is specific to one organisation: the letterhead title, address, paper form
 * number and logo all come from this plain object. The caller (a route handler) loads the organisation
 * row and fetches the logo bytes; the documents never touch the database, the network or the disk.
 */
export type PdfLogo = {
  /** The image file itself (PNG or JPEG bytes). */
  data: Buffer | Uint8Array;
  format: "png" | "jpg";
};

export type PdfOrg = {
  /** Organisation name. Used as the letterhead title when `letterheadTitle` is empty, and as the PDF author. */
  name: string;
  /** Heading printed at the top of the documents (e.g. the full legal name). Empty or missing = `name`. */
  letterheadTitle?: string | null;
  /** Address line printed under the heading on the Cash Voucher. Empty = no line. */
  address: string;
  /** Paper form number printed (small, top right) on the Payment Advice. null = nothing printed. */
  formNumber: string | null;
  /** The logo. null = the documents render exactly as the original does when its logo file is missing. */
  logo: PdfLogo | null;
  /** Not printed by the original documents; carried for callers that want them. */
  email?: string | null;
  phone?: string | null;
};

/** The heading the documents print: the letterhead title, or the organisation name when there is none. */
export function letterheadTitleOf(org: Pick<PdfOrg, "name" | "letterheadTitle">): string {
  return org.letterheadTitle?.trim() || org.name;
}
