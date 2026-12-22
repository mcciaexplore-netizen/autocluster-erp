/** Issue #85: "Failed to fetch" never clears. A network failure reads in plain words; one failed background refresh stays quiet; a message from a refresh goes when a later refresh works. */
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/components/hrstudio/api";
import { refreshQuietly } from "@/components/hrstudio/quiet-refresh";

afterEach(() => vi.unstubAllGlobals());

describe("api(): a request that never reached the server", () => {
  it("says so in plain words, as an ApiError with status 0, never the browser's 'Failed to fetch'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const error = await api("/state").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toBe("Couldn't reach the server. Check your internet connection and try again.");
    expect(error.message).not.toMatch(/failed to fetch/i);
  });

  it("leaves other failures as they were: an error the server sent keeps its status and its own words", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "Something specific." }) }));
    const error = await api("/state").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect([error.status, error.message]).toEqual([500, "Something specific."]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ fine: 1 }) }));
    expect(await api("/state")).toEqual({ fine: 1 });
    const other = new Error("boom");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(other));
    expect(await api("/state").catch((e) => e)).toBe(other);
  });
});

describe("refreshQuietly: the refresh when the browser window gets focus again", () => {
  const fail = (message = "Couldn't reach the server. Check your internet connection and try again.") => vi.fn().mockRejectedValue(new ApiError(0, message));

  it("says nothing when the refresh works", async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const report = vi.fn();
    const wait = vi.fn().mockResolvedValue(undefined);
    await refreshQuietly(refresh, report, { wait });
    expect([refresh.mock.calls.length, report.mock.calls.length, wait.mock.calls.length]).toEqual([1, 0, 0]);
  });

  it("says nothing when the first refresh fails and the retry works", async () => {
    const refresh = vi.fn().mockRejectedValueOnce(new ApiError(0, "x")).mockResolvedValueOnce(undefined);
    const report = vi.fn();
    const wait = vi.fn().mockResolvedValue(undefined);
    await refreshQuietly(refresh, report, { wait, retryAfterMs: 1234 });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(1234);
    expect(report).not.toHaveBeenCalled();
  });

  it("shows one message, in plain words, only when the retry fails too", async () => {
    const refresh = fail();
    const report = vi.fn();
    await refreshQuietly(refresh, report, { wait: async () => {} });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith("Couldn't reach the server. Check your internet connection and try again.");
  });

  it("gives a plain message even when what was thrown is not an Error", async () => {
    const report = vi.fn();
    await refreshQuietly(vi.fn().mockRejectedValue("nope"), report, { wait: async () => {} });
    expect(report).toHaveBeenCalledWith("The screen could not refresh. Please try again.");
  });

  it("drops the retry and the message when the screen is gone or the person has started a change", async () => {
    const refresh = fail();
    const report = vi.fn();
    await refreshQuietly(refresh, report, { wait: async () => {}, cancelled: () => true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    // cancelled only after the retry has started: its failure is dropped too
    let calls = 0;
    const refresh2 = fail();
    await refreshQuietly(refresh2, report, { wait: async () => {}, cancelled: () => ++calls > 1 });
    expect(report).not.toHaveBeenCalled();
  });
});

describe("App.tsx wiring (source)", () => {
  const app = fs.readFileSync("components/hrstudio/App.tsx", "utf8");
  it("every refresh that fails shows its message as a refresh message, and the focus refresh goes through refreshQuietly", () => {
    expect(app).not.toMatch(/refresh\(\)\s*\.catch\(\(error\) => setError/);
    expect(app).not.toMatch(/void refresh\(\)\.catch\(\(error\) => setError/);
    expect(app).toMatch(/refreshQuietly\(refresh, showRefreshError/);
    expect((app.match(/showRefreshError\(error\.message\)/g) ?? []).length).toBe(2); // opening the page, and the Retry button
  });
  it("a refresh that works clears a message that came from a refresh, and only that; a change the person makes resets it", () => {
    expect(app).toMatch(/if \(errorFromRefresh\.current\) \{\s*errorFromRefresh\.current = false;\s*setError\(""\);\s*\}/);
    expect((app.match(/errorFromRefresh\.current = false;/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
