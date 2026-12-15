/**
 * POST /api/public/v1/uploads/sign {fileName, size}: registers a file a visitor is attaching and returns
 * a short-lived upload ticket. The browser uploads straight to private storage with it, then the
 * website sends the returned token with the form. 10 per visitor per 10 minutes.
 * Kept for a website that hasn't been updated yet: it only works with Vercel Blob. The current website sends
 * the file through its own server to POST /uploads instead (works with Amazon S3 too).
 */
import { z } from "zod";
import { blobConfigured, blobEnv } from "@/lib/blob";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { signWebsiteUpload } from "@/lib/website-files";

const schema = z.object({
  fileName: z.string().trim().min(1, "Choose a file.").max(200, "The file name is too long."),
  size: z.number().int().nonnegative(),
});

export const POST = publicApi({ endpoint: "POST /uploads/sign", limit: "upload", create: true, schema }, async ({ db, body, now }) => {
  if (!blobConfigured()) return fail(503, "Attachments can't be received right now. Please send the form without it, or email it to us.");
  return ok({ ...(await signWebsiteUpload(db, body, blobEnv(), now)) }, 201);
});
