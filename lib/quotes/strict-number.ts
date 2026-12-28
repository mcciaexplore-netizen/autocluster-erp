/**
 * Whole-number money arithmetic for percentages (Issue #112, Pratik's retest): a percentage is held as basis points (1% = 100) and the share
 * of an amount is worked out with integers only, rounded half up, so a decimal such as 1.15 x 3000 = 3449.999... can never land on the wrong side
 * of a half. Plain functions with no imports: safe in the browser, the server and the tests.
 */

/** A percentage as whole basis points (1% = 100): 1.15 -> 115. Exact for any percentage with up to two decimals. */
export const percentToBasisPoints = (pct: number): number => Math.round(pct * 100);

/**
 * `amountPaise` x `basisPoints` / 10,000, rounded half up, in whole numbers only (no decimals in the middle, so 1.15% of 30.00 is 0.35, not 0.34).
 * Works in BigInt so a very large amount cannot lose a paisa. Never negative: an amount below 0 gives 0.
 */
export function shareOfPaise(amountPaise: number, basisPoints: number): number {
  if (!(amountPaise > 0) || !(basisPoints > 0)) return 0;
  const num = BigInt(Math.round(amountPaise)) * BigInt(Math.round(basisPoints));
  return Number((num + BigInt(5000)) / BigInt(10000));
}
