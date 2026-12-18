/**
 * POST /api/public/v1/uploads {fileName, size, data}: a file a visitor attaches on the website, sent by the
 * website's server. `data` is the file's first part (base64, WEBSITE_UPLOAD_PART_BYTES at most), or the whole
 * file when it fits in one part. Checks the type and size (25 MB), stores the file privately (Vercel Blob or
 * Amazon S3) and answers 201 {token, parts, partBytes, complete}. The website sends the token with the enquiry;
 * when `complete` is false it sends the other parts to /uploads/parts first. 10 files per visitor per 10 minutes.
 */
import { z } from "zod";
import { blobConfigured, blobEnv } from "@/lib/blob";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { base64Part, receiveWebsiteUpload } from "@/lib/website-files";

const schema = z.object({
  fileName: z.string().trim().min(1, "Choose a file.").max(200, "The file name is too long."),
  size: z.number().int().nonnegative(),
  data: base64Part,
});

export const POST = publicApi({ endpoint: "POST /uploads", limit: "upload", create: true, schema }, async ({ db, body, now }) => {
  if (!blobConfigured()) return fail(503, "Attachments can't be received right now. Please send the form without it, or email it to us.");
  const r = await receiveWebsiteUpload(db, { fileName: body.fileName, size: body.size, data: body.data }, blobEnv(), now);
  return ok({ ...r }, 201);
});
