/** "1 day's notice", "2 days' notice": the notice period of a leave type in words (Issue #78). One place, so the form, the server message and Settings agree. */
export function noticeWords(days: number): string {
  return `${days} ${days === 1 ? "day's" : "days'"} notice`;
}
