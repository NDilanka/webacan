/** Share of the HTML size. One decimal under 10 percent, so small ratios stay visible. */
export function shareLabel(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'n/a';
  const pct = ratio * 100;
  return pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
}
