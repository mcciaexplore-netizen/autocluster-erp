/**
 * Front door. Runs on the Node.js runtime (the Next.js 16 default).
 *
 * 1. Demo gate: when DEMO_PASSWORD is set (the demo site), the shared demo password comes first.
 * 2. Individual sign-in: without a sign-in cookie, pages go to /sign-in. This is only a quick
 *    check of the cookie; every page, server action, route and download checks the real
 *    session on the server (lib/auth/current-user.ts).
 */
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, SESSION_COOKIE, verifySessionToken } from "@/lib/auth/demo-gate";
import { DEVICE_COOKIE, FLOOR_COOKIE } from "@/lib/auth/floor-cookies";

/**
 * Pages and endpoints that work before signing in.
 * - /pd and /api/pd-token: the Payment Desk's emailed links (recommend a request, correct a sent-back one). The secret
 *   token in the link is the key, and every page and route there checks it on the server.
 * - /api/hr/integrations/events: HR Studio's endpoint for attendance and signature devices. It has no ERP cookie; it is
 *   protected by HR Studio's own scoped, revocable keys.
 */
// /website: the public Events page(s) the main website can show; only events switched on for the website are shown (the demo password still applies on the demo site).
const OPEN = ["/sign-in", "/api/auth", "/floor", "/pd", "/api/pd-token", "/api/hr/integrations/events", "/website"];

/**
 * Recruitment's public pages: a candidate has no ERP account. /apply/<token> (the application form, with its upload ticket at
 * /api/recruitment/upload) and /offer/<token> (a candidate's offer, with its letter at /api/recruitment/offer/<token>/letter), and the
 * interview's calendar file /api/recruitment/interview/<token>/ics. Each one checks its own token on the server and gives nothing without
 * a valid one. They are let through before the demo gate too, since an applicant cannot know the demo password. The same goes for the
 * public openings: the Careers page /website/careers and its feed /api/public/jobs (only open jobs with a working application form,
 * nothing about applications). (The staff routes
 * /api/recruitment/offers/<id>/letter, /resume, /candidates and /notifications are not here: they need an ERP sign-in.)
 */
const PUBLIC_RECRUITMENT = ["/apply/", "/offer/", "/api/recruitment/offer/", "/api/recruitment/interview/", "/api/recruitment/upload", "/website/careers", "/api/public/jobs"];
const isPublicRecruitment = (pathname: string) => PUBLIC_RECRUITMENT.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p));

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const back = pathname !== "/" ? `${pathname}${search}` : null;

  // Vercel Cron: no cookies; the route itself refuses anyone without the cron secret.
  if (pathname.startsWith("/api/cron/")) return NextResponse.next();
  // Health check for the hosting platform's load balancer: answers only {ok:true|false} (app/api/health/route.ts).
  if (pathname === "/api/health") return NextResponse.next();
  // The website's server (signed requests) and Razorpay (signed webhooks): each route checks its own signature.
  if (pathname.startsWith("/api/public/") || pathname.startsWith("/api/webhooks/")) return NextResponse.next();

  // Recruitment's token-gated public pages (see PUBLIC_RECRUITMENT).
  if (isPublicRecruitment(pathname)) return NextResponse.next();

  if (authEnabled()) {
    const passedGate = verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, Date.now());
    if (pathname === "/login") return passedGate ? NextResponse.redirect(new URL("/", request.url)) : NextResponse.next();
    if (!passedGate) {
      const url = new URL("/login", request.url);
      if (back) url.searchParams.set("next", back);
      return NextResponse.redirect(url);
    }
  } else if (pathname === "/login") {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  // Opened from the home screen on a shared shop-floor device: straight to the names.
  if (request.nextUrl.searchParams.get("source") === "home-screen" && request.cookies.get(DEVICE_COOKIE)?.value) {
    return NextResponse.redirect(new URL("/floor", request.url));
  }

  if (OPEN.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (getSessionCookie(request, { cookiePrefix: "acdri" })) return NextResponse.next();

  // Shared shop-floor device: an operator's PIN session may use the app (the server limits it to
  // Today's work); with nobody signed in, the device shows the names on /floor.
  if (request.cookies.get(DEVICE_COOKIE)?.value) {
    if (request.cookies.get(FLOOR_COOKIE)?.value) return NextResponse.next();
    if (!pathname.startsWith("/api/")) return NextResponse.redirect(new URL("/floor", request.url));
  }

  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const url = new URL("/sign-in", request.url);
  if (back) url.searchParams.set("next", back);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except Next.js build files and the browser icon.
  // The install files (manifest, icons) and the logo (brand/) load before anyone signs in. So do Attendance's own install files: its
  // manifest (browsers fetch manifests without cookies) and its service worker script (public/attendance-sw.js).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|attendance/manifest.json|attendance-sw.js|icons/|brand/).*)"],
};
