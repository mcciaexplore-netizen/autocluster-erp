import "server-only";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db } from "@/db";
import { getInvoiceSettings } from "@/db/invoicing-common";
import { getInvoiceDetail, getSalesOrderDetail } from "@/db/invoicing-read";
import { settings, type InvoiceSettings } from "@/db/schema";
import { stateByCode } from "@/lib/india";
import { buildInvoiceModel, buildSalesOrderModel, type InvoicePdfModel, type PdfOrg, type PdfPictures, type SalesOrderPdfModel } from "@/lib/invoicing/pdf-model";
import { signatureDataUrl } from "@/lib/quotes/signature";

const stateName = (code: string) => stateByCode(code)?.name ?? null;

async function orgOf(pan: string): Promise<PdfOrg> {
  const [r] = await db.select().from(settings).where(eq(settings.id, 1));
  return {
    name: r?.orgName ?? "",
    address: r?.orgAddress ?? "",
    gstin: r?.orgGstin ?? "",
    phone: r?.orgPhone ?? "",
    email: r?.orgEmail ?? "",
    pan,
    cin: r?.quoteCin ?? "",
    isoLine: r?.quoteIsoLine ?? "",
    letterhead: r?.quoteLetterhead ?? "",
    website: r?.quoteWebsite ?? "",
    registeredOffice: r?.quoteRegisteredOffice ?? "",
    homeStateName: stateName(r?.homeStateCode ?? "") ?? "",
  };
}

/** The signed QR text as a picture (a data address). null when there is no text or it is too long for a QR code to hold. */
export async function qrPicture(text: string | null): Promise<string | null> {
  if (!text) return null;
  try {
    return await QRCode.toDataURL(text, { errorCorrectionLevel: "L", margin: 1, width: 240 });
  } catch {
    return null;
  }
}

/** Only the files named in Settings > Invoicing are read here, on the server, after the route has checked the permission. */
async function pictures(st: Pick<InvoiceSettings, "logoFileId" | "sealFileId" | "signatureFileId">, qrText: string | null): Promise<PdfPictures> {
  const [logo, seal, signature, qr] = await Promise.all([
    st.logoFileId ? signatureDataUrl(st.logoFileId) : null,
    st.sealFileId ? signatureDataUrl(st.sealFileId) : null,
    st.signatureFileId ? signatureDataUrl(st.signatureFileId) : null,
    qrPicture(qrText),
  ]);
  return { logo, seal, signature, qr };
}

/** Everything the invoice PDF prints. The permission check is the caller's (the route). null when the document does not exist. */
export async function getInvoicePdfModel(id: string): Promise<InvoicePdfModel | null> {
  const d = await getInvoiceDetail(db, id);
  if (!d) return null;
  const st = await getInvoiceSettings(db);
  const [org, pics] = await Promise.all([orgOf(st.pan), pictures(st, d.doc.signedQr)]);
  return buildInvoiceModel({ doc: d.doc, lines: d.lines, org, st, salesOrderNumber: d.salesOrder?.number ?? null, refInvoice: d.ref ? { number: d.ref.number ?? "", date: d.ref.docDate } : null, stateName, pictures: pics });
}

export async function getSalesOrderPdfModel(id: string): Promise<SalesOrderPdfModel | null> {
  const d = await getSalesOrderDetail(db, id);
  if (!d) return null;
  const st = await getInvoiceSettings(db);
  const [org, pics] = await Promise.all([orgOf(st.pan), pictures(st, null)]);
  return buildSalesOrderModel({ so: d.so, lines: d.lines, org, st, quotationNo: d.quotationNo, stateName, pictures: pics });
}
