export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(v)) {
    const [r, g, b] = v.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-f]{6}$/i.test(v)) return `#${v.toUpperCase()}`;
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(mix(ar, br))}${h(mix(ag, bg))}${h(mix(ab, bb))}`.toUpperCase();
}

function saturationAndLightness(hex: string): { s: number; l: number } {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { s, l };
}

/** First saturated, mid-lightness brand color (prefers colors the site itself uses), or null for grey-only palettes. */
export function pickAccent(colors: Array<{ hex: string; source: string | null }>): string | null {
  const usable = colors.filter(({ hex }) => {
    const { s, l } = saturationAndLightness(hex);
    return s >= 0.25 && l >= 0.18 && l <= 0.82;
  });
  const preferred = usable.find((c) => c.source === 'site') ?? usable[0];
  return preferred ? preferred.hex : null;
}
