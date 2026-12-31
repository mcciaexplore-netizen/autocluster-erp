/** How many finished items a list shows before "Show all". */
export const FINISHED_SHOWN = 10;

/** What waits for someone first, then the finished ones; each part keeps the order it came in (newest first). */
export function waitingFirst<T>(items: readonly T[], finished: (x: T) => boolean, all: boolean) {
  const waiting = items.filter((x) => !finished(x));
  const done = items.filter(finished);
  const show = all ? done : done.slice(0, FINISHED_SHOWN);
  return { waiting, shown: [...waiting, ...show], done: done.length, hidden: done.length - show.length };
}
