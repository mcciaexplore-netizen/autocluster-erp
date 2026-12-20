/**
 * A clock that starts at a fixed moment and then runs as usual, for tests whose result depends on the day or the hour of the day
 * (Attendance: check-in opens at 8:00 AM, a Sunday or a holiday is a day off). With the real clock those tests passed on a weekday in
 * office hours and failed on a Sunday or before 8 am (Issue #43).
 *
 * It is not frozen on purpose: Attendance builds some notification keys from Date.now() (the same request can be noticed twice), and
 * two calls must not get the same key. So time keeps moving from the moment given here, at the normal speed, and a test that waits
 * or measures a duration still gets the right answer.
 *
 * Only Date is changed (timers, the database driver and Node itself are left alone). `new Date()` and `Date.now()` are shifted;
 * `new Date(anything)`, `Date.UTC`, `Date.parse`, `instanceof Date` and `Date()` behave as before. Call the function it returns to
 * put the real Date back (afterAll).
 *
 *   const stop = startClockAt("2026-12-16T10:00:00+05:30"); // a Wednesday, 10:00 in India
 *   ...
 *   stop();
 */
export function startClockAt(moment: string): () => void {
  const RealDate = globalThis.Date;
  const start = RealDate.parse(moment);
  if (Number.isNaN(start)) throw new Error(`startClockAt: "${moment}" is not a date and time (write it like 2026-12-16T10:00:00+05:30).`);
  const shift = start - RealDate.now();
  const shiftedNow = () => RealDate.now() + shift;
  const ShiftedDate = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
    get: (target, prop, receiver) => (prop === "now" ? shiftedNow : Reflect.get(target, prop, receiver)),
  });
  globalThis.Date = ShiftedDate;
  return () => {
    globalThis.Date = RealDate;
  };
}
