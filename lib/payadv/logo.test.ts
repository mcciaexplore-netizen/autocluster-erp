/**
 * The logo loader: which addresses it will touch (the SSRF guard), its limits, and its cache. No network is
 * used: the resolver and the HTTP GET are replaced by fakes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearLogoCache, downloadLogo, isBlockedAddress, loadOrgLogo, parseLogoUrl, type LogoFetchDeps, type LogoResponse } from "./logo";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)]);

async function* chunks(...parts: Uint8Array[]) {
  for (const part of parts) yield part;
}

const ok = (bytes: Uint8Array, extra: Partial<LogoResponse> = {}): LogoResponse => ({ status: 200, location: null, contentLength: bytes.length, body: chunks(bytes), destroy: vi.fn(), ...extra });
const redirect = (location: string, status = 302): LogoResponse => ({ status, location, contentLength: 0, body: chunks(), destroy: vi.fn() });

function fakes(routes: Record<string, LogoResponse | (() => Promise<LogoResponse>)>, dns: Record<string, string[]> = {}) {
  const calls: { url: string; address: string }[] = [];
  const deps: LogoFetchDeps = {
    resolve: vi.fn(async (host: string) => {
      if (!(host in dns)) throw new Error("ENOTFOUND");
      return dns[host];
    }),
    get: vi.fn(async ({ url, address }) => {
      calls.push({ url: url.toString(), address });
      const route = routes[url.toString()];
      if (!route) throw new Error("no route");
      return typeof route === "function" ? route() : route;
    }),
  };
  return { deps, calls };
}

const PUBLIC = { "logo.example.com": ["93.184.216.34"], "cdn.example.org": ["203.0.114.9"] };

describe("isBlockedAddress", () => {
  it.each([
    "0.0.0.0", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.8.8.8", "169.254.169.254", "172.16.0.1", "172.31.255.255",
    "192.0.0.1", "192.0.2.5", "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.7", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fe80::abcd%eth0", "febf::1", "fec0::1", "fc00::1", "fd12:3456::1", "ff02::1", "2001:db8::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "100::1",
    "::ffff:127.0.0.1", "::ffff:10.1.2.3", "::ffff:169.254.169.254", "::ffff:7f00:1", "::ffff:0:127.0.0.1", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:7f00:1::1", "2002:c0a8:101::",
    "not an ip", "", "999.1.1.1", "1.2.3", "1::2::3",
  ])("refuses %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "1.1.1.1", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1", "192.0.3.1", "198.17.0.1", "198.20.0.1", "223.255.255.255", "2606:2800:220:1:248:1893:25c8:1946", "2001:4860:4860::8888", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::"])("allows %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe("parseLogoUrl", () => {
  it("accepts a plain https address", () => {
    expect(parseLogoUrl("https://logo.example.com/a/logo.png?v=2")?.hostname).toBe("logo.example.com");
    expect(parseLogoUrl("  https://logo.example.com:443/x.png ")?.port).toBe("");
    expect(parseLogoUrl("https://8.8.8.8/logo.png")).not.toBeNull();
  });

  it.each([
    ["http (not encrypted)", "http://logo.example.com/logo.png"],
    ["another scheme", "ftp://logo.example.com/logo.png"],
    ["a file", "file:///etc/passwd"],
    ["javascript", "javascript:alert(1)"],
    ["data", "data:image/png;base64,AAAA"],
    ["a user name", "https://user@logo.example.com/logo.png"],
    ["a password", "https://user:secret@logo.example.com/logo.png"],
    ["another port", "https://logo.example.com:8443/logo.png"],
    ["localhost", "https://localhost/logo.png"],
    ["a localhost sub-name", "https://app.localhost/logo.png"],
    ["a .local name", "https://printer.local/logo.png"],
    ["a .internal name", "https://metadata.google.internal/logo.png"],
    ["a name without a dot", "https://intranet/logo.png"],
    ["loopback", "https://127.0.0.1/logo.png"],
    ["loopback in short form", "https://127.1/logo.png"],
    ["loopback as one number", "https://2130706433/logo.png"],
    ["loopback in hex", "https://0x7f.0.0.1/logo.png"],
    ["the cloud metadata address", "https://169.254.169.254/latest/meta-data"],
    ["a private address", "https://10.0.0.5/logo.png"],
    ["IPv6 loopback", "https://[::1]/logo.png"],
    ["IPv4 inside IPv6", "https://[::ffff:127.0.0.1]/logo.png"],
    ["not an address", "not a url"],
    ["empty", "  "],
    ["too long", `https://logo.example.com/${"a".repeat(3000)}`],
  ])("refuses %s", (_name, raw) => {
    expect(parseLogoUrl(raw)).toBeNull();
  });
});

describe("downloadLogo", () => {
  it("downloads a PNG and a JPEG, reading the type from the bytes (not from the address or any header)", async () => {
    const png = fakes({ "https://logo.example.com/logo.jpg": ok(PNG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.jpg", png.deps)).toEqual({ data: PNG, format: "png" });
    const jpg = fakes({ "https://logo.example.com/logo.png": ok(JPG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", jpg.deps)).toEqual({ data: JPG, format: "jpg" });
  });

  it("connects to the address it resolved and checked (no second lookup that could be swapped)", async () => {
    const { deps, calls } = fakes({ "https://logo.example.com/logo.png": ok(PNG) }, PUBLIC);
    await downloadLogo("https://logo.example.com/logo.png", deps);
    expect(calls).toEqual([{ url: "https://logo.example.com/logo.png", address: "93.184.216.34" }]);
    expect(deps.resolve).toHaveBeenCalledTimes(1);
  });

  it("prefers an IPv4 address when the host has both", async () => {
    const { deps, calls } = fakes({ "https://logo.example.com/logo.png": ok(PNG) }, { "logo.example.com": ["2606:2800:220:1::1", "93.184.216.34"] });
    await downloadLogo("https://logo.example.com/logo.png", deps);
    expect(calls[0].address).toBe("93.184.216.34");
  });

  it("refuses a host name that resolves to a private address, even when it also resolves to a public one", async () => {
    const privateOnly = fakes({ "https://sneaky.example.com/logo.png": ok(PNG) }, { "sneaky.example.com": ["10.0.0.7"] });
    expect(await downloadLogo("https://sneaky.example.com/logo.png", privateOnly.deps)).toBeNull();
    expect(privateOnly.deps.get).not.toHaveBeenCalled();
    const mixed = fakes({ "https://sneaky.example.com/logo.png": ok(PNG) }, { "sneaky.example.com": ["93.184.216.34", "169.254.169.254"] });
    expect(await downloadLogo("https://sneaky.example.com/logo.png", mixed.deps)).toBeNull();
    expect(mixed.deps.get).not.toHaveBeenCalled();
    const v6 = fakes({ "https://sneaky.example.com/logo.png": ok(PNG) }, { "sneaky.example.com": ["::1"] });
    expect(await downloadLogo("https://sneaky.example.com/logo.png", v6.deps)).toBeNull();
  });

  it("never makes a request for an address that fails the checks", async () => {
    const { deps } = fakes({}, PUBLIC);
    for (const bad of ["http://logo.example.com/logo.png", "https://127.0.0.1/logo.png", "https://localhost/logo.png", "https://user:pw@logo.example.com/x.png"]) {
      expect(await downloadLogo(bad, deps)).toBeNull();
    }
    expect(deps.get).not.toHaveBeenCalled();
  });

  it("follows a redirect to another public https address", async () => {
    const { deps, calls } = fakes({ "https://logo.example.com/a.png": redirect("https://cdn.example.org/b.png"), "https://cdn.example.org/b.png": ok(PNG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/a.png", deps)).toEqual({ data: PNG, format: "png" });
    expect(calls.map((c) => c.url)).toEqual(["https://logo.example.com/a.png", "https://cdn.example.org/b.png"]);
  });

  it("follows a relative redirect", async () => {
    const { deps } = fakes({ "https://logo.example.com/a.png": redirect("/real/b.png", 301), "https://logo.example.com/real/b.png": ok(PNG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/a.png", deps)).not.toBeNull();
  });

  it.each([
    ["an internal address", "https://169.254.169.254/latest/meta-data"],
    ["loopback", "https://127.0.0.1/logo.png"],
    ["a name that resolves privately", "https://internal.example.com/logo.png"],
    ["plain http", "http://cdn.example.org/b.png"],
    ["another port", "https://cdn.example.org:8443/b.png"],
    ["a file", "file:///etc/passwd"],
  ])("refuses a redirect to %s", async (_name, target) => {
    const { deps, calls } = fakes({ "https://logo.example.com/a.png": redirect(target), [target]: ok(PNG) }, { ...PUBLIC, "internal.example.com": ["192.168.0.9"] });
    expect(await downloadLogo("https://logo.example.com/a.png", deps)).toBeNull();
    expect(calls.map((c) => c.url)).toEqual(["https://logo.example.com/a.png"]);
  });

  it("gives up after 3 redirects", async () => {
    const routes: Record<string, LogoResponse> = {};
    for (let i = 0; i < 6; i++) routes[`https://logo.example.com/${i}.png`] = redirect(`https://logo.example.com/${i + 1}.png`);
    routes["https://logo.example.com/4.png"] = ok(PNG);
    const { deps, calls } = fakes(routes, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/0.png", deps)).toBeNull();
    expect(calls).toHaveLength(4);
    const within = fakes({ ...routes, "https://logo.example.com/3.png": ok(PNG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/0.png", within.deps)).not.toBeNull();
  });

  it("refuses an error status and an empty body", async () => {
    for (const response of [{ ...ok(PNG), status: 404 }, { ...ok(PNG), status: 500 }, { ...ok(PNG), status: 204, body: null }, redirect("")]) {
      const { deps } = fakes({ "https://logo.example.com/logo.png": response }, PUBLIC);
      expect(await downloadLogo("https://logo.example.com/logo.png", deps)).toBeNull();
    }
  });

  it("refuses a file over the size limit: by the declared size, and while reading when the declaration lies", async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(2000)]);
    const declared = fakes({ "https://logo.example.com/logo.png": ok(big) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", declared.deps, { maxBytes: 1000 })).toBeNull();
    const lying = fakes({ "https://logo.example.com/logo.png": ok(big, { contentLength: 50 }) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", lying.deps, { maxBytes: 1000 })).toBeNull();
    const silent = fakes({ "https://logo.example.com/logo.png": ok(big, { contentLength: null, body: chunks(big.subarray(0, 900), big.subarray(900)) }) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", silent.deps, { maxBytes: 1000 })).toBeNull();
    const fits = fakes({ "https://logo.example.com/logo.png": ok(PNG) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", fits.deps, { maxBytes: PNG.length })).not.toBeNull();
  });

  it("the default limit is 1 MB", async () => {
    const justOver = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
    const { deps } = fakes({ "https://logo.example.com/logo.png": ok(justOver, { contentLength: null }) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", deps)).toBeNull();
  });

  it("refuses files that are not a PNG or JPEG (an SVG, a web page, a PDF, an empty file) whatever they claim to be", async () => {
    for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), Buffer.from("<html><body>Not found</body></html>"), Buffer.from("%PDF-1.7 ......"), Buffer.alloc(0), Buffer.from([0x89, 0x50])]) {
      const { deps } = fakes({ "https://logo.example.com/logo.png": ok(bytes) }, PUBLIC);
      expect(await downloadLogo("https://logo.example.com/logo.png", deps)).toBeNull();
    }
  });

  it("gives up after the time limit when the server never answers", async () => {
    const { deps } = fakes({ "https://logo.example.com/logo.png": () => new Promise<LogoResponse>(() => {}) }, PUBLIC);
    const started = Date.now();
    expect(await downloadLogo("https://logo.example.com/logo.png", deps, { timeoutMs: 40 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("gives up after the time limit when the body stalls half way, and when the name lookup hangs", async () => {
    async function* stalls() {
      yield PNG;
      await new Promise(() => {});
    }
    const slowBody = fakes({ "https://logo.example.com/logo.png": ok(PNG, { contentLength: null, body: stalls() }) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", slowBody.deps, { timeoutMs: 40 })).toBeNull();
    const hang: LogoFetchDeps = { resolve: () => new Promise(() => {}), get: vi.fn() };
    expect(await downloadLogo("https://logo.example.com/logo.png", hang, { timeoutMs: 40 })).toBeNull();
    expect(hang.get).not.toHaveBeenCalled();
  });

  it("never throws: a network error, a failing lookup and a broken body all answer null", async () => {
    const down = fakes({ "https://logo.example.com/logo.png": () => Promise.reject(new Error("ECONNRESET")) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", down.deps)).toBeNull();
    expect(await downloadLogo("https://nowhere.example.com/logo.png", down.deps)).toBeNull();
    async function* breaks() {
      yield PNG;
      throw new Error("socket hang up");
    }
    const broken = fakes({ "https://logo.example.com/logo.png": ok(PNG, { contentLength: null, body: breaks() }) }, PUBLIC);
    expect(await downloadLogo("https://logo.example.com/logo.png", broken.deps)).toBeNull();
  });

  it("closes every response it opened", async () => {
    const first = redirect("https://cdn.example.org/b.png");
    const second = ok(PNG);
    const { deps } = fakes({ "https://logo.example.com/a.png": first, "https://cdn.example.org/b.png": second }, PUBLIC);
    await downloadLogo("https://logo.example.com/a.png", deps);
    expect(first.destroy).toHaveBeenCalled();
    expect(second.destroy).toHaveBeenCalled();
  });
});

describe("loadOrgLogo", () => {
  beforeEach(() => clearLogoCache());
  const org = (id: string, logoUrl: string | null) => ({ id, logoUrl });

  it("is null without an address, and never calls out for it", async () => {
    const { deps } = fakes({}, PUBLIC);
    expect(await loadOrgLogo(org("o1", null), deps)).toBeNull();
    expect(await loadOrgLogo(org("o1", ""), deps)).toBeNull();
    expect(await loadOrgLogo(org("o1", "   "), deps)).toBeNull();
    expect(deps.resolve).not.toHaveBeenCalled();
  });

  it("caches a good logo per organisation and address for 10 minutes", async () => {
    const { deps } = fakes({ "https://logo.example.com/logo.png": () => Promise.resolve(ok(PNG)) }, PUBLIC);
    let clock = 1_000_000;
    const now = () => clock;
    const url = "https://logo.example.com/logo.png";
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).toEqual({ data: PNG, format: "png" });
    clock += 9 * 60 * 1000;
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).not.toBeNull();
    expect(deps.get).toHaveBeenCalledTimes(1);
    clock += 2 * 60 * 1000; // 11 minutes in: expired
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).not.toBeNull();
    expect(deps.get).toHaveBeenCalledTimes(2);
  });

  it("the cache never crosses organisations, and a changed address is a new entry", async () => {
    const { deps } = fakes({ "https://logo.example.com/a.png": () => Promise.resolve(ok(PNG)), "https://logo.example.com/b.png": () => Promise.resolve(ok(JPG)) }, PUBLIC);
    expect((await loadOrgLogo(org("o1", "https://logo.example.com/a.png"), deps))?.format).toBe("png");
    expect((await loadOrgLogo(org("o2", "https://logo.example.com/a.png"), deps))?.format).toBe("png");
    expect(deps.get).toHaveBeenCalledTimes(2);
    expect((await loadOrgLogo(org("o1", "https://logo.example.com/b.png"), deps))?.format).toBe("jpg");
    expect(deps.get).toHaveBeenCalledTimes(3);
  });

  it("remembers a failure only briefly (1 minute), so a fixed address is picked up soon", async () => {
    let healthy = false;
    const { deps } = fakes({ "https://logo.example.com/logo.png": () => (healthy ? Promise.resolve(ok(PNG)) : Promise.reject(new Error("down"))) }, PUBLIC);
    let clock = 5_000_000;
    const now = () => clock;
    const url = "https://logo.example.com/logo.png";
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).toBeNull();
    healthy = true;
    clock += 30_000;
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).toBeNull(); // still remembered
    expect(deps.get).toHaveBeenCalledTimes(1);
    clock += 31_000;
    expect(await loadOrgLogo(org("o1", url), deps, {}, now)).not.toBeNull();
    expect(deps.get).toHaveBeenCalledTimes(2);
  });

  it("shares one download between simultaneous requests", async () => {
    let release: (r: LogoResponse) => void = () => {};
    const { deps } = fakes({ "https://logo.example.com/logo.png": () => new Promise<LogoResponse>((resolve) => (release = resolve)) }, PUBLIC);
    const url = "https://logo.example.com/logo.png";
    const all = Promise.all([loadOrgLogo(org("o1", url), deps), loadOrgLogo(org("o1", url), deps), loadOrgLogo(org("o1", url), deps)]);
    await vi.waitFor(() => expect(deps.get).toHaveBeenCalledTimes(1));
    release(ok(PNG));
    const results = await all;
    expect(results.every((r) => r?.format === "png")).toBe(true);
    expect(deps.get).toHaveBeenCalledTimes(1);
  });

  it("never throws, whatever the address", async () => {
    const { deps } = fakes({}, PUBLIC);
    for (const bad of ["https://127.0.0.1/x.png", "http://logo.example.com/x.png", "garbage", "https://nowhere.example.com/x.png"]) {
      await expect(loadOrgLogo(org("o9", bad), deps)).resolves.toBeNull();
    }
  });
});
