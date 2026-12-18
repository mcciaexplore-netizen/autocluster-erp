import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

// The website's server and Razorpay never have the demo password or a sign-in cookie:
// /api/public/* and /api/webhooks/* must never be sent to the demo-password screen.
describe("front door: website and webhook endpoints skip the demo password", () => {
  beforeEach(() => {
    vi.stubEnv("DEMO_MODE", "true");
    vi.stubEnv("DEMO_PASSWORD", "something");
  });
  afterEach(() => vi.unstubAllEnvs());

  const run = (path: string, method = "GET") => proxy(new NextRequest(new URL(path, "https://erp.example.com"), { method }));
  const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

  it("lets the website API and webhooks through with no cookies", () => {
    for (const path of ["/api/public/v1/ping", "/api/public/v1/enquiries", "/api/public/v1/gst/27AAACA1234A1Z5", "/api/webhooks/razorpay?x-vercel-protection-bypass=t"]) {
      for (const method of ["GET", "POST"]) expect(passedThrough(run(path, method)), `${method} ${path}`).toBe(true);
    }
  });

  it("still sends everything else to the demo-password screen", () => {
    for (const path of ["/", "/crm", "/api/files/1", "/api/publicity", "/api/public"]) {
      const res = run(path);
      expect(passedThrough(res), path).toBe(false);
      expect(res.headers.get("location"), path).toContain("/login");
    }
  });
});
