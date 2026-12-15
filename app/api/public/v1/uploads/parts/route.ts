/**
 * POST /api/public/v1/uploads/parts {token, index, data}: a later part (1, 2, ...) of a file started with
 * POST /uploads. The last part completes the file in storage. Answers 200 {token, parts, partBytes, complete}.
 * 100 parts per visitor per 10 minutes.
 */
import { z } from "zod";
import { blobConfigured } from "@/lib/blob";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { base64Part, receiveWebsiteUploadPart } from "@/lib/website-files";

const schema = z.object({
  token: z.string().trim().min(1).max(100),
  index: z.number().int().min(1).max(100),
  data: base64Part,
});

export const POST = publicApi({ endpoint: "POST /uploads/parts", limit: "uploadPart", create: true, schema }, async ({ db, body, now }) => {
  if (!blobConfigured()) return fail(503, "Attachments can't be received right now. Please send the form without it, or email it to us.");
  return ok({ ...(await receiveWebsiteUploadPart(db, body, now)) });
});
