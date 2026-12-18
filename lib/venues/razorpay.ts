/**
 * Razorpay, for venue payments. Keys live in env vars (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET,
 * RAZORPAY_WEBHOOK_SECRET), never in Settings. Test keys (rzp_test_…) mean test mode.
 *
 * A demo copy of the ERP (DEMO_MODE=true) without keys uses a simulated Razorpay: orders and
 * payments behave as the real flow, but no money moves and nothing leaves the server. A real copy
 * (demo mode off) without keys has online payments off. Tests swap in their own (setGateway).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type GatewayMode = "live" | "test" | "simulated" | "off";

export interface Gateway {
  mode: GatewayMode;
  /** Shown to the website for checkout (public). */
  keyId: string | null;
  createOrder(o: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<{ id: string }>;
  refund(o: { paymentId: string; amountPaise: number; notes: Record<string, string> }): Promise<{ id: string }>;
  /** Checkout's signature: HMAC(order_id|payment_id) with the key secret. */
  checkoutSignatureOk(orderId: string, paymentId: string, signature: string): boolean;
  /** Webhook signature: HMAC(raw body) with the webhook secret. */
  webhookSignatureOk(rawBody: string, signature: string): boolean;
}

const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function realGateway(keyId: string, keySecret: string, webhookSecret: string): Gateway {
  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  const call = async (path: string, body: unknown) => {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
    if (!res.ok || !json.id) throw new Error(`Razorpay said ${res.status}: ${json.error?.description ?? "no details"}`);
    return { id: json.id };
  };
  return {
    mode: keyId.startsWith("rzp_live_") ? "live" : "test",
    keyId,
    createOrder: (o) => call("/orders", { amount: o.amountPaise, currency: "INR", receipt: o.receipt.slice(0, 40), notes: o.notes }),
    refund: (o) => call(`/payments/${o.paymentId}/refund`, { amount: o.amountPaise, notes: o.notes }),
    checkoutSignatureOk: (orderId, paymentId, signature) => same(hmac(keySecret, `${orderId}|${paymentId}`), signature),
    webhookSignatureOk: (raw, signature) => !!webhookSecret && same(hmac(webhookSecret, raw), signature),
  };
}

/** The simulated Razorpay of a demo copy: ids start with "sim_"; signatures use a secret derived from AUTH_SECRET. */
export function simulatedGateway(secret = process.env.AUTH_SECRET ?? "demo"): Gateway {
  const key = hmac(secret, "simulated-razorpay");
  return {
    mode: "simulated",
    keyId: "rzp_test_simulated",
    createOrder: async () => ({ id: `order_sim_${randomBytes(9).toString("hex")}` }),
    refund: async () => ({ id: `rfnd_sim_${randomBytes(9).toString("hex")}` }),
    checkoutSignatureOk: (orderId, paymentId, signature) => same(hmac(key, `${orderId}|${paymentId}`), signature),
    webhookSignatureOk: (raw, signature) => same(hmac(key, raw), signature),
  };
}
/** What the simulated checkout signs (only the ERP itself uses it, for the demo's "test payment"). */
export const simulatedSignature = (orderId: string, paymentId: string, secret = process.env.AUTH_SECRET ?? "demo") => hmac(hmac(secret, "simulated-razorpay"), `${orderId}|${paymentId}`);

const OFF: Gateway = {
  mode: "off",
  keyId: null,
  createOrder: async () => {
    throw new Error("Online payments aren't set up.");
  },
  refund: async () => {
    throw new Error("Online payments aren't set up.");
  },
  checkoutSignatureOk: () => false,
  webhookSignatureOk: () => false,
};

const g = globalThis as unknown as { erpGateway?: Gateway };
export function setGateway(x: Gateway | null) {
  g.erpGateway = x ?? undefined;
}

export function gateway(env: NodeJS.ProcessEnv = process.env): Gateway {
  if (g.erpGateway) return g.erpGateway;
  const id = env.RAZORPAY_KEY_ID?.trim();
  const secret = env.RAZORPAY_KEY_SECRET?.trim();
  if (id && secret) return realGateway(id, secret, env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "");
  return env.DEMO_MODE === "true" ? simulatedGateway(env.AUTH_SECRET) : OFF;
}

export const GATEWAY_LABEL: Record<GatewayMode, string> = { live: "live", test: "test mode", simulated: "simulated (demo: no money moves)", off: "not set up" };
