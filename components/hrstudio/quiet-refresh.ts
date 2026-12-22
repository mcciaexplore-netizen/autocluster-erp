/**
 * Refreshing HR Studio when the browser window gets focus again (Issue #85). The tab may have been asleep, or the network may be
 * switching; one failed background refresh is not worth a red banner. This tries once, waits, tries once more, and only then tells the
 * person. A later successful refresh clears that message (the caller does that), so it never stays after things work again.
 */
export interface QuietRefreshOptions {
  /** How long to wait before the one retry, in milliseconds. */
  retryAfterMs?: number;
  /** Waits; replaced in tests. */
  wait?: (ms: number) => Promise<void>;
  /** True when the screen has gone away or the person has started a change: then the retry (and the message) are dropped. */
  cancelled?: () => boolean;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function refreshQuietly(refresh: () => Promise<void>, report: (message: string) => void, opts: QuietRefreshOptions = {}): Promise<void> {
  try {
    await refresh();
    return;
  } catch {
    // one failure is kept quiet: try again below
  }
  await (opts.wait ?? sleep)(opts.retryAfterMs ?? 4000);
  if (opts.cancelled?.()) return;
  try {
    await refresh();
  } catch (error) {
    if (opts.cancelled?.()) return;
    report(error instanceof Error && error.message ? error.message : "The screen could not refresh. Please try again.");
  }
}
