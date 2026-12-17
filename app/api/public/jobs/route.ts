/**
 * GET /api/public/jobs: the job openings people can apply for, as JSON, for the website's careers page (ADDITION, not in the App Hub;
 * same pattern as the ERP's /api/public/events). No sign-in; read only.
 * Only jobs whose public application form works are listed (open job, active department, active form), and for each only what the public
 * application page (/apply/<token>) already shows: title, department, kind of job, description, requirements and the link to apply.
 * Never a number of applications, a candidate or anything internal. Answers are cached for a minute at the edge (lib/recruitment/public-feed.ts).
 */
import { logError } from "@/lib/recruitment/host-adapter";
import { publicOpenings } from "@/lib/recruitment/openings";
import { feedErrorHeaders, feedHeaders, FEED_CORS } from "@/lib/recruitment/public-feed";

export async function GET() {
  try {
    const jobs = await publicOpenings();
    return Response.json({ jobs }, { headers: feedHeaders() });
  } catch (e) {
    logError("[recruitment] public jobs feed", e);
    return Response.json({ error: "The job openings could not be read right now." }, { status: 500, headers: feedErrorHeaders });
  }
}

/** Browsers ask first (CORS preflight) when another site's page reads this feed with extra headers. */
export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
