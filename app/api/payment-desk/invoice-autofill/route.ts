/**
 * Invoice auto-fill for the request forms: reads the Tax Invoice the person just uploaded and suggests the
 * bill number, date, amounts, payee and the issuer's bank details. Ported from the original Payment Advice
 * app's POST /api/invoice-autofill; same prompt, same limits, same answers.
 *
 *   POST { pathname: "pa/<orgId>/pending-uploads/<batch>/TAX_INVOICE-<name>.pdf|jpg|jpeg|png" }
 *   200 { autoFill: { billNo, billDate, basicAmount, gstAmount, payeeName, bankAccountNo, bankIfsc, bankName, vendor } }
 *       (`vendor` is an ACTIVE vendor of the signed-in person's own organisation, only when the name matched
 *       confidently, else null)
 *   otherwise { autoFill: null, error } with 400 (bad reference / wrong file), 422 (nothing readable),
 *       429 (too many), 502 (reading failed), 503 (not available: no GEMINI_API_KEY).
 *   Refused before anything else: 401 signed out, 404 no organisation, 403 no "submit requests" permission.
 *
 * Differences from the original, on purpose:
 *  - the original route was open to anyone (public form); here the person must be signed in and allowed to
 *    submit requests (submit.create);
 *  - only files in THIS organisation's own pending-uploads folder (pa/<orgId>/pending-uploads/) are read, and the
 *    vendors offered for matching are this organisation's;
 *  - the file size limit is the organisation's upload limit (setting maxFileMb, 10 MB by default); the rate limit
 *    (20 reads per 10 minutes) is per signed-in person instead of per IP address.
 *
 * Privacy: OFF unless GEMINI_API_KEY is set. Only then is the uploaded invoice sent to Google (Gemini); without
 * the key the invoice is never even read from storage.
 */
import { get, head } from "@/lib/storage";
import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { paVendors } from "@/db/schema-payadv";
import { blobAuth } from "@/lib/blob";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { routeAllowPa } from "@/lib/payadv/context";
import {
  createRateLimiter,
  findConfidentInvoiceVendor,
  INVOICE_AUTOFILL_MESSAGES as MESSAGES,
  INVOICE_EXTRACTION_PROMPT,
  INVOICE_MODEL,
  INVOICE_RESPONSE_JSON_SCHEMA,
  invoiceExtractionSchema,
  isOrgTaxInvoicePath,
  type InvoiceVendorCandidate,
} from "@/lib/payadv/invoice-autofill";

// No `runtime` setting: with cacheComponents on, Next.js refuses it (route handlers already run on Node.js).
export const maxDuration = 30;

/** Each call sends a file to Gemini (cost), so it is throttled per signed-in person per warm instance. Best effort. */
const isRateLimited = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });

const requestSchema = z.object({ pathname: z.string().max(1024) });

const refuse = (error: string, status: number) => NextResponse.json({ autoFill: null, error }, { status, headers: { "Cache-Control": "no-store" } });

async function readBlobAsBase64(pathname: string, maxBytes: number) {
  const result = await get(pathname, { access: "private", useCache: false, ...blobAuth() });
  if (!result || result.statusCode !== 200 || !result.stream) throw new Error("Blob unavailable");
  const reader = result.stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      // Belt and braces next to the metadata size check: never buffer more than the limit, whatever the stored metadata claims.
      if (total > maxBytes) throw new Error("Invoice file too large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("base64");
}

/**
 * A deliberately silent best-effort helper. It is not an authoritative extraction service: failed/unreadable
 * documents simply produce no fields and leave the established manual form flow untouched.
 */
export async function POST(request: Request) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;

  if (isRateLimited(`${ctx.org.id}:${ctx.user.id}`)) return refuse(MESSAGES.rateLimited, 429);

  // Only a Tax Invoice already uploaded to the private Blob store (by the form, under this organisation's
  // pending-uploads folder) is accepted. There is no direct file upload path, so this route cannot be used to
  // push arbitrary files to Gemini, nor to read another organisation's files.
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isOrgTaxInvoicePath(ctx.org.id, parsed.data.pathname)) return refuse(MESSAGES.invalidReference, 400);
  const { pathname } = parsed.data;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("Gemini invoice auto-fill requested without GEMINI_API_KEY configured");
    return refuse(MESSAGES.notAvailable, 503);
  }

  const { maxFileBytes } = fileLimitsFrom(ctx.settings);
  try {
    const metadata = await head(pathname, blobAuth());
    if (metadata.size > maxFileBytes || !["application/pdf", "image/jpeg", "image/png"].includes(metadata.contentType)) {
      return refuse(MESSAGES.badFile(ctx.settings.maxFileMb), 400);
    }
    const mimeType = metadata.contentType;
    const base64 = await readBlobAsBase64(pathname, maxFileBytes);

    let vendorRows: InvoiceVendorCandidate[];
    try {
      vendorRows = await db
        .select({
          id: paVendors.id,
          companyName: paVendors.companyName,
          contactPerson: paVendors.contactPerson,
          contactPhone: paVendors.contactPhone,
          address: paVendors.address,
          email: paVendors.email,
          gstin: paVendors.gstin,
          udyamNumber: paVendors.udyamNumber,
        })
        .from(paVendors)
        .where(and(eq(paVendors.orgId, ctx.org.id), eq(paVendors.isActive, true)));
    } catch (error) {
      // Invoice fields remain useful even when the vendor list cannot be read; in that case we simply skip
      // matching the extracted payee to a canonical vendor record.
      console.warn("Invoice auto-fill vendor lookup unavailable", error instanceof Error ? error.message : error);
      vendorRows = [];
    }

    const ai = new GoogleGenAI({ apiKey });
    const result = await ai.models.generateContent({
      model: INVOICE_MODEL,
      contents: [{ text: INVOICE_EXTRACTION_PROMPT }, { inlineData: { mimeType, data: base64 } }],
      config: { responseMimeType: "application/json", responseJsonSchema: INVOICE_RESPONSE_JSON_SCHEMA, temperature: 0 },
    });
    const extracted = invoiceExtractionSchema.safeParse(JSON.parse(result.text || "null"));
    if (!extracted.success || !Object.values(extracted.data).some((value) => value !== null)) {
      return refuse(MESSAGES.nothingFound, 422);
    }

    const matchedVendor = findConfidentInvoiceVendor(extracted.data.payeeName, vendorRows);
    // Only a real, active vendor selected above is returned as `vendor`: the client has no path to turn an
    // unmatched extracted name into a vendorId. `payeeName` is also returned as plain free text alongside it
    // (same as billNo/amounts) so the client can use it as a Beneficiary Name fallback when no known bank account
    // exists for the matched vendor, or no vendor was confidently matched at all. It is never used to select or
    // create a vendor, only to pre-fill an editable text field.
    return NextResponse.json(
      {
        autoFill: {
          billNo: extracted.data.billNo,
          billDate: extracted.data.billDate,
          basicAmount: extracted.data.basicAmount,
          gstAmount: extracted.data.gstAmount,
          payeeName: extracted.data.payeeName,
          bankAccountNo: extracted.data.bankAccountNo,
          bankIfsc: extracted.data.bankIfsc,
          bankName: extracted.data.bankName,
          vendor: matchedVendor,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    // Invoice quality, model response and provider failures are intentionally non-blocking. Keep minimal server
    // observability without exposing an extraction/provider error to the person.
    console.warn("Gemini invoice auto-fill unavailable", error instanceof Error ? error.message : error);
    return refuse(MESSAGES.readFailed, 502);
  }
}
