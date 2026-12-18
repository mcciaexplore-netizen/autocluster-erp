/**
 * The organisation block of the refund PDF (pure): the letterhead title, address, paper form number and logo
 * all come from the organisation's own row, never from a constant.
 */
import type { PaOrganization } from "../../../db/schema-payadv";
import type { PdfLogo, PdfOrg } from "../pdf/types";

export function pdfOrgFor(org: Pick<PaOrganization, "name" | "letterheadTitle" | "address" | "formNumber" | "email" | "phone">, logo: PdfLogo | null): PdfOrg {
  return { name: org.name, letterheadTitle: org.letterheadTitle, address: org.address, formNumber: org.formNumber, logo, email: org.email, phone: org.phone };
}
