const INT = new Intl.NumberFormat('en-US');

export function fmtInt(value: number | null | undefined): string {
  return value === null || value === undefined ? 'n/a' : INT.format(Math.round(value));
}

export function fmtCompact(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'n/a';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

export function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'n/a';
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

export function fmtPct(ratio: number | null | undefined): string {
  return ratio === null || ratio === undefined ? 'n/a' : `${(ratio * 100).toFixed(1)}%`;
}
