/**
 * The organisation's logo as bytes, for the emails (and the PDFs: the PDF routes call this and pass the
 * bytes to the render functions). The organisation stores a web address (pa_organizations.logo_url); this
 * downloads it, safely, and never throws: any problem means "no logo" (null) and the email or PDF simply
 * goes out without the image.
 *
 * Safety (the address is typed by an organisation administrator, so the server must not be steerable into
 * fetching internal addresses):
 *  - https only, standard port, no user name or password in the address;
 *  - the host name is resolved here and EVERY address it resolves to must be public. Private, loopback,
 *    link-local, carrier-grade NAT, documentation, multicast and reserved ranges (IPv4 and IPv6, including
 *    IPv4-mapped IPv6) are refused, as are "localhost" style names;
 *  - the connection is made to the address that was just checked (not a second lookup), so DNS rebinding
 *    cannot swap in an internal address between the check and the download;
 *  - redirects are followed (at most 3) but every hop goes through the same checks;
 *  - 5 second limit for the whole download, 1 MB size limit (checked on the declared size and while reading);
 *  - the file type is read from the first bytes (PNG or JPEG only; the declared type is ignored).
 * A good result is cached in memory per organisation and address for 10 minutes, a failure for 1 minute (so
 * a slow or broken address does not delay every email, but a fixed one is picked up soon).
 */
import "server-only";
import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import type { PaOrganization } from "@/db/schema-payadv";
import { resolveLogo } from "./pdf/logo";

export type OrgLogo = { data: Buffer; format: "png" | "jpg" };

export const LOGO_TIMEOUT_MS = 5_000;
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_CACHE_MS = 10 * 60 * 1000;
export const LOGO_FAILURE_CACHE_MS = 60 * 1000;
export const LOGO_MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2048;
const MAX_CACHE_ENTRIES = 200;

// ---------------------------------------------------------------------------------------------
// Which addresses are public (pure)
// ---------------------------------------------------------------------------------------------

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null;
}

function blockedIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 || // "this network"
    a === 10 || // private
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local (cloud metadata lives here)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // documentation
    (a === 192 && b === 88 && c === 99) || // 6to4 relay
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // documentation
    (a === 203 && b === 0 && c === 113) || // documentation
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Eight 16-bit groups of an IPv6 address (with an optional dotted IPv4 tail and zone id), or null when it is not one. */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  if (!text.includes(":")) return null;
  const tail = text.slice(text.lastIndexOf(":") + 1);
  if (tail.includes(".")) {
    const octets = ipv4Octets(tail);
    if (!octets) return null;
    text = `${text.slice(0, text.lastIndexOf(":") + 1)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const all = halves.length === 1 ? head : [...head, ...Array<string>(missing).fill("0"), ...rest];
  const groups = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.length === 8 && groups.every((n) => !Number.isNaN(n)) ? groups : null;
}

const embeddedV4 = (high: number, low: number) => [high >> 8, high & 255, low >> 8, low & 255];

/**
 * True when connecting to this IP address from the server must be refused: it is not a public internet
 * address (or it is not an IP address at all). Handles IPv4, IPv6 and IPv4 addresses wrapped in IPv6.
 */
export function isBlockedAddress(ip: string): boolean {
  const v4 = ipv4Octets(ip);
  if (v4) return blockedIpv4(v4);
  const g = ipv6Groups(ip);
  if (!g) return true;
  // The first 96 bits are zero: unspecified, loopback, and the old IPv4-compatible form.
  if (g.slice(0, 6).every((n) => n === 0)) return true;
  // ::ffff:a.b.c.d (IPv4-mapped) and ::ffff:0:a.b.c.d (IPv4-translated): judge the IPv4 address inside.
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return blockedIpv4(embeddedV4(g[6], g[7]));
  if (g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0) return blockedIpv4(embeddedV4(g[6], g[7]));
  // NAT64 (64:ff9b::/96): judge the IPv4 address inside; the local-use block (64:ff9b:1::/48) is refused.
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).every((n) => n === 0) ? blockedIpv4(embeddedV4(g[6], g[7])) : true;
  if (g[0] === 0x2002) return blockedIpv4(embeddedV4(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((n) => n === 0)) return true; // discard-only
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local (deprecated)
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

const BLOCKED_NAME_SUFFIXES = [".localhost", ".local", ".localdomain", ".internal", ".intranet", ".lan", ".home", ".corp", ".home.arpa"];

/**
 * The address checks that need no network: https, standard port, no credentials, and a host that is not
 * obviously internal (an IP in a private range, "localhost", a bare name without a dot, ".local" ...).
 * Returns the parsed URL, or null.
 */
export function parseLogoUrl(raw: string): URL | null {
  const text = raw.trim();
  if (!text || text.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  const host = hostOf(url);
  if (!host) return null;
  if (net.isIP(host)) return isBlockedAddress(host) ? null : url;
  if (!host.includes(".")) return null;
  if (host === "localhost" || BLOCKED_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  return url;
}

/** The host of a URL as a bare lower-case name or IP (no brackets, no trailing dot). */
function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

// ---------------------------------------------------------------------------------------------
// Downloading
// ---------------------------------------------------------------------------------------------

export interface LogoResponse {
  status: number;
  location: string | null;
  contentLength: number | null;
  body: AsyncIterable<Uint8Array> | null;
  /** Stops reading and frees the connection. */
  destroy(): void;
}

export interface LogoFetchDeps {
  /** All addresses of a host name. */
  resolve(host: string): Promise<string[]>;
  /** One HTTPS GET, made to exactly this (already checked) address, without following redirects. */
  get(target: { url: URL; address: string; signal: AbortSignal }): Promise<LogoResponse>;
}

const defaultResolve: LogoFetchDeps["resolve"] = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/** The real GET: connects to the checked address, sends the host name for TLS (certificate checked against it), no compression. */
const defaultGet: LogoFetchDeps["get"] = ({ url, address, signal }) =>
  new Promise((resolve, reject) => {
    const host = hostOf(url);
    const request = https.request(
      {
        host: address,
        family: net.isIP(address) || undefined,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: net.isIP(host) ? undefined : host,
        headers: { Host: url.host, Accept: "image/png,image/jpeg;q=0.9,*/*;q=0.1", "Accept-Encoding": "identity", "User-Agent": "PaymentDesk-LogoLoader/1.0" },
        agent: false,
        signal,
      },
      (response) => {
        // An aborted download must end quietly (an unhandled 'error' event would crash the process).
        response.on("error", () => {});
        const length = Number(response.headers["content-length"]);
        resolve({
          status: response.statusCode ?? 0,
          location: typeof response.headers.location === "string" ? response.headers.location : null,
          contentLength: Number.isFinite(length) ? length : null,
          body: response,
          destroy: () => response.destroy(),
        });
      },
    );
    request.on("error", reject);
    request.end();
  });

export const defaultLogoDeps: LogoFetchDeps = { resolve: defaultResolve, get: defaultGet };

class Aborted extends Error {}

/** Waits for a promise, but gives up (rejects) the moment the signal aborts. */
function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Aborted("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Aborted("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** A URL that passed parseLogoUrl, plus the one public address to connect to (null when any address of the host is not public). */
async function checkedTarget(raw: string, deps: LogoFetchDeps, signal: AbortSignal): Promise<{ url: URL; address: string } | null> {
  const url = parseLogoUrl(raw);
  if (!url) return null;
  const host = hostOf(url);
  const addresses = net.isIP(host) ? [host] : await until(deps.resolve(host), signal);
  if (!addresses.length || addresses.some(isBlockedAddress)) return null;
  return { url, address: addresses.find((a) => net.isIPv4(a)) ?? addresses[0] };
}

async function readCapped(body: AsyncIterable<Uint8Array>, maxBytes: number, signal: AbortSignal): Promise<Buffer | null> {
  const iterator = body[Symbol.asyncIterator]();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await until(iterator.next(), signal);
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) return null;
      chunks.push(Buffer.from(next.value));
    }
  } finally {
    void iterator.return?.();
  }
  return Buffer.concat(chunks);
}

export interface LogoLoadOptions {
  timeoutMs?: number;
  maxBytes?: number;
}

/**
 * Downloads the image at a web address under all the rules above and returns it as a PNG / JPEG logo, or null.
 * Exported for tests; the app calls loadOrgLogo.
 */
export async function downloadLogo(rawUrl: string, deps: LogoFetchDeps = defaultLogoDeps, options: LogoLoadOptions = {}): Promise<OrgLogo | null> {
  const maxBytes = options.maxBytes ?? LOGO_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? LOGO_TIMEOUT_MS);
  try {
    const { signal } = controller;
    let current = rawUrl;
    for (let hop = 0; hop <= LOGO_MAX_REDIRECTS; hop += 1) {
      const target = await checkedTarget(current, deps, signal);
      if (!target) return null;
      const response = await until(deps.get({ url: target.url, address: target.address, signal }), signal);
      try {
        if (response.status >= 300 && response.status < 400 && response.location) {
          current = new URL(response.location, target.url).toString();
          continue;
        }
        if (response.status !== 200 || !response.body) return null;
        if (response.contentLength !== null && response.contentLength > maxBytes) return null;
        const bytes = await readCapped(response.body, maxBytes, signal);
        return bytes ? resolveLogo({ data: bytes, format: "png" }) : null;
      } finally {
        response.destroy();
      }
    }
    return null; // too many redirects
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort(); // closes anything still open
  }
}

// ---------------------------------------------------------------------------------------------
// The cached loader the app uses
// ---------------------------------------------------------------------------------------------

type CacheEntry = { at: number; logo: OrgLogo | null };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<OrgLogo | null>>();

/** Forgets every cached logo (tests; also handy after changing the logo address). */
export function clearLogoCache(): void {
  cache.clear();
  inFlight.clear();
}

/**
 * The organisation's logo, or null when it has none, the address is not acceptable, or the download failed.
 * Never throws. Cached per organisation and address (a changed address is a new entry).
 */
export async function loadOrgLogo(org: Pick<PaOrganization, "id" | "logoUrl">, deps: LogoFetchDeps = defaultLogoDeps, options: LogoLoadOptions = {}, now: () => number = Date.now): Promise<OrgLogo | null> {
  const url = org.logoUrl?.trim();
  if (!url) return null;
  const key = `${org.id}\n${url}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < (hit.logo ? LOGO_CACHE_MS : LOGO_FAILURE_CACHE_MS)) return hit.logo;
  const running = inFlight.get(key);
  if (running) return running;
  const job = (async () => {
    let logo: OrgLogo | null = null;
    try {
      logo = await downloadLogo(url, deps, options);
    } catch {
      logo = null;
    }
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: now(), logo });
    return logo;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}
