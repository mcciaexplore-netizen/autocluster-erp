import "server-only";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { BLOB_NOT_SET_MESSAGE, blobToken } from "@/lib/blob";
import { isValidPendingUploadPath } from "@/lib/payadv/attachments/client-upload";
import { createRateLimiter } from "./rate-limit";

/**
 * Upload tickets for the request forms (ported from the original's POST /api/attachments/upload). The browser asks
 * for a short-lived ticket per file and then sends the file straight to Vercel Blob (server functions only accept
 * about 4.5 MB). The ticket is only issued for a path inside THIS organisation's pending-uploads folder, for a PDF,
 * JPG or PNG, up to the organisation's own file-size limit.
 *
 * One function serves both entrances: the signed-in route (the organisation is the person's) and the emailed-link
 * route (the organisation is the one the link's request belongs to).
 */

/** Tickets per key (person or link) per warm instance. High, because one submission can carry several files; it only stops sustained bursts. */
const isRateLimited = createRateLimiter({ limit: 120, windowMs: 10 * 60 * 1000 });

export const UPLOAD_RATE_LIMITED_MESSAGE = "Too many uploads from this connection. Please wait a few minutes and try again.";
export const UPLOAD_NOT_ALLOWED_MESSAGE = "Only PDF, JPEG, and PNG attachments are allowed.";
export const UPLOAD_FAILED_MESSAGE = "Could not authorize attachment upload.";

export async function issueUploadTicket(input: { request: Request; orgId: string; maxFileBytes: number; rateKey: string }): Promise<Response> {
  const { request, orgId, maxFileBytes, rateKey } = input;
  // Without a storage token (a local copy of the app) nothing can be uploaded; say so plainly instead of failing obscurely.
  const token = blobToken();
  if (!token) return NextResponse.json({ error: BLOB_NOT_SET_MESSAGE }, { status: 503 });

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });
  }
  // Only the ticket request is accepted: Blob's completion callback (which could not reach a local computer anyway) is not used.
  if (body?.type !== "blob.generate-client-token") return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });
  if (isRateLimited(rateKey)) return NextResponse.json({ error: UPLOAD_RATE_LIMITED_MESSAGE }, { status: 429 });

  try {
    const result = await handleUpload({
      token,
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        if (!isValidPendingUploadPath(orgId, pathname) || !/\.(pdf|jpe?g|png)$/i.test(pathname)) throw new Error(UPLOAD_NOT_ALLOWED_MESSAGE);
        return {
          allowedContentTypes: ["application/pdf", "image/jpeg", "image/png"],
          maximumSizeInBytes: maxFileBytes,
          addRandomSuffix: true,
          validUntil: Date.now() + 10 * 60 * 1000,
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[Payment Desk] upload ticket refused", error);
    // As in the original (app/api/attachments/upload/route.ts:46-52): the reason is the answer, status 400.
    return NextResponse.json({ error: error instanceof Error ? error.message : UPLOAD_FAILED_MESSAGE }, { status: 400 });
  }
}

/** The most pathnames one cleanup request may carry (the original's limit). */
export const CLEANUP_MAX_PATHNAMES = 10;
