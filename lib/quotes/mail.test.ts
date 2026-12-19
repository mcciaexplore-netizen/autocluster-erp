import { describe, expect, it, vi } from "vitest";
import { mailConnected, NOT_CONNECTED_NOTE, sendMail } from "./mail";

const env = { OUTLOOK_TENANT_ID: "tenant-x", OUTLOOK_CLIENT_ID: "client-x", OUTLOOK_CLIENT_SECRET: "secret-x", OUTLOOK_MAILBOX: "mailbox@example.test" };
const mail = { to: "customer@example.test", subject: "Test Request Form", body: "Hello", attachment: { name: "TRF.docx", bytes: new Uint8Array([1, 2, 3]) } };

describe("sending the Test Request Form by email", () => {
  it("is not connected without the four Outlook settings, and says so in plain words", async () => {
    expect(mailConnected({})).toBe(false);
    expect(mailConnected({ ...env, OUTLOOK_MAILBOX: " " })).toBe(false);
    expect(mailConnected(env)).toBe(true);
    const f = vi.fn();
    await expect(sendMail(mail, {}, f as unknown as typeof fetch)).rejects.toThrow(NOT_CONNECTED_NOTE);
    expect(f, "nothing is sent over the internet when not connected").not.toHaveBeenCalled();
    expect(NOT_CONNECTED_NOTE).toMatch(/outbox/);
  });

  it("when connected, signs in and sends one mail with the Word file attached (the fetch is replaced: no internet)", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return String(url).includes("oauth2") ? new Response(JSON.stringify({ access_token: "tok" }), { status: 200 }) : new Response(null, { status: 202 });
    });
    await sendMail(mail, env, f as unknown as typeof fetch);
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain("/sendMail");
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const sent = JSON.parse(String(calls[1].init?.body)) as { message: { toRecipients: { emailAddress: { address: string } }[]; attachments: { name: string; contentBytes: string }[] } };
    expect(sent.message.toRecipients[0].emailAddress.address).toBe("customer@example.test");
    expect(sent.message.attachments[0]).toMatchObject({ name: "TRF.docx", contentBytes: Buffer.from([1, 2, 3]).toString("base64") });
  });

  it("a refused sign-in or send is a plain message, not a crash with details", async () => {
    const refuse = (status: number, signIn: boolean) =>
      vi.fn(async (url: string | URL | Request) => (String(url).includes("oauth2") ? new Response("{}", { status: signIn ? status : 200 }) : new Response("no", { status })));
    await expect(sendMail(mail, env, refuse(401, true) as unknown as typeof fetch)).rejects.toThrow(/did not accept the sign-in/);
    const f2 = vi.fn(async (url: string | URL | Request) => (String(url).includes("oauth2") ? new Response(JSON.stringify({ access_token: "t" }), { status: 200 }) : new Response("no", { status: 500 })));
    await expect(sendMail(mail, env, f2 as unknown as typeof fetch)).rejects.toThrow(/could not send the email/);
  });
});
