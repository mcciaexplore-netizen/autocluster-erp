/** Audio Translation: a one-time slot for uploading the recording straight to private storage. Signed-in people with the "audio.use" permission only (the original app had no sign-in). */
import { routeAllow } from "@/lib/auth/guard";
import { storageTokenResponse } from "@/lib/audio-translation/server";

/** The original app allowed its functions 60 seconds on Vercel; long recordings are transcribed in 15-minute chunks. */
export const maxDuration = 60;

export async function POST(request: Request) {
  const gate = await routeAllow("audio.use");
  if (gate.denied) return gate.denied;
  return storageTokenResponse(request);
}
