/**
 * Checks a copy of the ERP from the outside, the way the website's server calls it:
 *
 *   npm run website:check -- https://erpone-acdri-test.vercel.app
 *
 * Reads WEBSITE_API_KEY_ID / WEBSITE_API_SECRET (the website key) and, for a Preview copy,
 * VERCEL_AUTOMATION_BYPASS_SECRET from the environment or .env.local / .env.website-test.
 * Never prints them. Sends one test enquiry (company "Website check").
 */
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { signedHeaders } from "../lib/public-api/signing";

config({ path: ".env.website-test", quiet: true });
config({ path: ".env.local", quiet: true });

const base = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https?:\/\//.test(base)) {
  console.error("Give the ERP's address, e.g. npm run website:check -- https://erpone-acdri-test.vercel.app");
  process.exit(1);
}
const keyId = process.env.WEBSITE_API_KEY_ID ?? "";
const secret = process.env.WEBSITE_API_SECRET ?? "";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
if (!keyId || secret.length < 32) {
  console.error("WEBSITE_API_KEY_ID / WEBSITE_API_SECRET aren't set (see .env.website-test).");
  process.exit(1);
}
const VISITOR = "203.0.113.10"; // a documentation address, not a real visitor

let failed = 0;
const line = (ok: boolean, what: string, got: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"}  ${what}: ${got}`);
};

async function call(method: string, path: string, body?: unknown, o: { idem?: string; sign?: boolean; at?: number } = {}) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const headers: Record<string, string> = bypass ? { "x-vercel-protection-bypass": bypass } : {};
  if (o.sign !== false) Object.assign(headers, signedHeaders(keyId, secret, { method, path, timestamp: o.at ?? Math.floor(Date.now() / 1000), visitorIp: VISITOR, idempotencyKey: o.idem ?? "", body: raw }));
  const res = await fetch(base + path, { method, headers, body: raw || undefined, redirect: "manual" });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON: e.g. Vercel's login page */
  }
  return { status: res.status, json, headers: res.headers, raw, sent: headers };
}

async function main() {
  console.log(`Checking ${base}${bypass ? " (with the Preview bypass)" : ""}\n`);
  const ping = await call("GET", "/api/public/v1/ping");
  line(ping.status === 200, "Signed connection check", `${ping.status} ${ping.json.error ?? ping.json.app ?? ""}`);
  if (ping.status === 401 && !ping.json.error) console.log("      (Vercel's login page: the Preview bypass is missing or wrong)");
  if (ping.status !== 200) return;

  const unsigned = await call("GET", "/api/public/v1/ping", undefined, { sign: false });
  line(unsigned.status === 401, "Unsigned request refused", String(unsigned.status));
  const old = await call("GET", "/api/public/v1/ping", undefined, { at: Math.floor(Date.now() / 1000) - 600 });
  line(old.status === 401, "10-minute-old request refused", String(old.status));

  const gst = await call("GET", "/api/public/v1/gst/27AAAAA0000A1Z5");
  line([200, 404, 503].includes(gst.status), "GST lookup answers plainly", `${gst.status} ${gst.json.error ?? gst.json.legalName ?? ""}`);

  const halls = await call("GET", "/api/public/v1/halls");
  const list = (halls.json.halls as { slug: string }[] | undefined) ?? [];
  line(halls.status === 200 && list.length > 0, "Halls for the website", `${halls.status} ${list.map((h) => h.slug).join(", ") || (halls.json.error ?? "")}`);
  if (list[0]) {
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
    const av = await call("GET", `/api/public/v1/halls/${list[0].slug}/availability?from=${from}&to=${to}`);
    const days = (av.json.days as { status: string }[] | undefined) ?? [];
    line(av.status === 200 && days.length === 7, "Availability for a week", `${av.status} ${days.map((d) => d.status).join(", ") || (av.json.error ?? "")}`);
  }

  const up = await call("POST", "/api/public/v1/uploads/sign", { fileName: "drawing.pdf", size: 1234 }, { idem: `check-${randomUUID()}` });
  line(up.status === 201 || up.status === 503, "Attachment ticket", `${up.status} ${up.status === 201 ? "ticket given" : (up.json.error ?? "")}`);

  const form = {
    serviceId: "rubber-polymer-testing",
    kind: "testing",
    name: "Website Check",
    company: "Website check",
    email: "website.check@example.com",
    phone: "9822012345",
    message: "Automatic check of the website connection. Safe to delete.",
    consent: true,
    fields: { sampleDescription: "Check sample", sampleCount: "1" },
    source: "website-check",
  };
  const idem = `check-${randomUUID()}`;
  const first = await call("POST", "/api/public/v1/enquiries", form, { idem });
  line(first.status === 201 && typeof first.json.reference === "string", "Enquiry saved", `${first.status} ${first.json.reference ?? first.json.error ?? ""}`);
  if (first.status === 201) {
    const again = await call("POST", "/api/public/v1/enquiries", form, { idem, at: Math.floor(Date.now() / 1000) + 1 });
    line(again.status === 201 && again.json.reference === first.json.reference && again.headers.get("idempotent-replayed") === "true", "Same form sent twice: one enquiry", `${again.status} ${again.json.reference ?? again.json.error ?? ""}`);
    const replay = await fetch(base + "/api/public/v1/enquiries", { method: "POST", headers: first.sent, body: first.raw, redirect: "manual" });
    line(replay.status === 409, "Exact copy of a signed request refused", String(replay.status));
  }
  const bad = await call("POST", "/api/public/v1/enquiries", { ...form, phone: "123", consent: false }, { idem: `check-${randomUUID()}` });
  line(bad.status === 422, "Bad form refused with field messages", `${bad.status} ${Object.keys((bad.json.errors as object) ?? {}).join(", ")}`);
}

main()
  .then(() => {
    console.log(failed ? `\n${failed} check(s) failed.` : "\nAll checks passed.");
    process.exitCode = failed ? 1 : 0;
  })
  .catch((e) => {
    console.error(`Couldn't reach ${base}: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
