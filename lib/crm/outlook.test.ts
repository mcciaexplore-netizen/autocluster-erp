import { describe, expect, it } from "vitest";
import { demoInbox, enquiryPrefillFromEmail, fetchInbox, missingOutlookSettings, outlookConfig, OutlookError, parseGraphMessage } from "./outlook";

const FULL = { OUTLOOK_TENANT_ID: "t", OUTLOOK_CLIENT_ID: "c", OUTLOOK_CLIENT_SECRET: "s", OUTLOOK_MAILBOX: "enquiries@example.com" };

describe("Outlook settings", () => {
  it("are 'not connected' until all four exist, and name only what is missing (never a value)", () => {
    expect(outlookConfig({})).toBeNull();
    expect(outlookConfig({ ...FULL, OUTLOOK_CLIENT_SECRET: " " })).toBeNull();
    expect(missingOutlookSettings({})).toEqual(["OUTLOOK_TENANT_ID", "OUTLOOK_CLIENT_ID", "OUTLOOK_CLIENT_SECRET", "OUTLOOK_MAILBOX"]);
    expect(missingOutlookSettings({ ...FULL, OUTLOOK_MAILBOX: "" })).toEqual(["OUTLOOK_MAILBOX"]);
    expect(missingOutlookSettings(FULL)).toEqual([]);
    expect(outlookConfig(FULL)).toMatchObject({ mailbox: "enquiries@example.com" });
  });

  it("the code holds no keys", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("lib/crm/outlook.ts", "utf8");
    expect(src).not.toMatch(/client_secret\s*[:=]\s*["'][^"']{8,}/i);
    expect(src).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});

describe("the demo emails shown while Outlook is not connected", () => {
  it("are made up: example.com addresses, each with its own id, spread over recent days", () => {
    const list = demoInbox("2026-12-19");
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(new Set(list.map((e) => e.id)).size).toBe(list.length);
    for (const e of list) expect(e.fromEmail, e.id).toMatch(/\.example\.com$/);
    const times = list.map((e) => Date.parse(e.receivedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });
});

describe("reading a message from Microsoft", () => {
  it("keeps the sender, subject and text, and drops a message with no id", () => {
    const m = parseGraphMessage({ id: "AAA", subject: "  Salt spray  ", from: { emailAddress: { name: "Rahul Pawar", address: "Rahul@Sample.Example.com" } }, receivedDateTime: "2026-12-18T09:00:00Z", body: { content: "Hello\r\nPlease quote." }, hasAttachments: true });
    expect(m).toMatchObject({ id: "AAA", subject: "Salt spray", fromName: "Rahul Pawar", fromEmail: "rahul@sample.example.com", hasAttachments: true });
    expect(m!.body).toBe("Hello\nPlease quote.");
    expect(parseGraphMessage({ subject: "no id" })).toBeNull();
    expect(parseGraphMessage({ id: "B" })!.subject).toBe("(no subject)");
  });

  it("makes an enquiry form start from an email: title without Re:, the sender, the text", () => {
    expect(enquiryPrefillFromEmail({ subject: "Re: Quote for UTM", fromName: "Meera", fromEmail: "m@x.example.com", body: "Need 10 samples tested." })).toEqual({ title: "Quote for UTM", contactName: "Meera", email: "m@x.example.com", notes: "Need 10 samples tested." });
  });
});

describe("fetching the inbox (never the real internet)", () => {
  const cfg = outlookConfig(FULL)!;
  const reply = (ok: boolean, status: number, body: unknown) => async () => ({ ok, status, json: async () => body });

  it("signs in, then reads the newest emails", async () => {
    const calls: string[] = [];
    const fake = async (url: string) => {
      calls.push(url);
      return url.includes("/oauth2/") ? { ok: true, status: 200, json: async () => ({ access_token: "tok" }) } : { ok: true, status: 200, json: async () => ({ value: [{ id: "1", subject: "Hello" }, { subject: "no id" }] }) };
    };
    const list = await fetchInbox(cfg, { fetch: fake });
    expect(list.map((e) => e.id)).toEqual(["1"]);
    expect(calls[0]).toContain("login.microsoftonline.com");
    expect(calls[1]).toContain("/mailFolders/inbox/messages");
    expect(calls[1]).toContain(encodeURIComponent(cfg.mailbox));
  });

  it("says in plain words when Microsoft refuses", async () => {
    await expect(fetchInbox(cfg, { fetch: reply(false, 401, {}) })).rejects.toThrow(OutlookError);
    await expect(fetchInbox(cfg, { fetch: reply(true, 200, {}) })).rejects.toThrow(/did not give access/);
    let n = 0;
    const second404 = async () => (n++ === 0 ? { ok: true, status: 200, json: async () => ({ access_token: "t" }) } : { ok: false, status: 404, json: async () => ({}) });
    await expect(fetchInbox(cfg, { fetch: second404 })).rejects.toThrow(/mailbox could not be found/);
  });
});
