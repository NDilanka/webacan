import type { FactoryModel } from './types';

export const CARD_WIDTH = 1600;
export const CARD_HEIGHT = 900;

const INK = '#000000';
const DEFAULT_ACCENT = '#2563EB';

function cssFamily(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function validHex(value: string | null): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_ACCENT;
}

function percent(value: number | null): string {
  return value === null ? 'n/a' : `${Math.round(value * 100)}%`;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

function ms(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: string, start: number, family: string, maxWidth: number): void {
  let size = start;
  do {
    ctx.font = `${weight} ${size}px ${family}`;
    size -= 4;
  } while (ctx.measureText(text).width > maxWidth && size > 32);
}

/** Draws the share card from real telemetry only. Every number comes from the factory model. */
export function renderFactoryCard(model: FactoryModel, shareUrl: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the card.');

  const sans = cssFamily('--font-rethink', 'system-ui, sans-serif');
  const digits = cssFamily('--font-doto', sans);
  const mono = 'ui-monospace, Menlo, Consolas, monospace';
  const accent = validHex(model.brand.accent);
  const totals = model.totals;
  const tokens = model.pages.filter((p) => p.ok).reduce((sum, p) => sum + p.markdownTokensEst, 0);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, CARD_WIDTH - 48, CARD_HEIGHT - 48);

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `28px ${mono}`;
  ctx.fillText('WEBACAN · FACTORIO MAP OF THE LIVE INTERNET', 80, 110);

  fitFont(ctx, model.domain, '600', 128, sans, CARD_WIDTH - 160);
  ctx.fillText(model.domain, 80, 258);
  ctx.fillStyle = accent;
  ctx.fillRect(80, 284, 320, 14);

  const stats: Array<[string, string]> = [
    ['URLs discovered', count(totals.urlsDiscovered)],
    ['Pages to Markdown', `${totals.pagesOk}/${totals.pagesTotal}`],
    ['Markdown tokens (est.)', count(tokens)],
    ['Markdown vs HTML size', percent(totals.compressionRatio)],
    ['Wall time', ms(totals.wallMs)],
    ['Context.dev credits used', count(totals.creditsConsumed)],
  ];
  const gap = 40;
  const cellW = (CARD_WIDTH - 160 - gap * 2) / 3;
  const cellH = 180;
  stats.forEach(([label, value], i) => {
    const x = 80 + (i % 3) * (cellW + gap);
    const y = 340 + Math.floor(i / 3) * (cellH + gap);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.strokeRect(x, y, cellW, cellH);
    ctx.fillStyle = INK;
    ctx.font = `22px ${mono}`;
    ctx.fillText(label.toUpperCase(), x + 28, y + 50);
    fitFont(ctx, value, '400', 92, digits, cellW - 56);
    ctx.fillText(value, x + 28, y + 150);
  });

  ctx.font = `22px ${mono}`;
  ctx.fillText(`Live telemetry from Context.dev responses · cache ${model.cacheStatus} · built ${model.builtAt}`, 80, 800);
  ctx.font = `26px ${mono}`;
  ctx.fillText(shareUrl, 80, 850);
  ctx.textAlign = 'right';
  ctx.font = `600 32px ${sans}`;
  ctx.fillText('Powered by Context.dev', CARD_WIDTH - 80, 850);

  return canvas;
}

export async function downloadFactoryCard(model: FactoryModel, shareUrl: string): Promise<void> {
  const sans = cssFamily('--font-rethink', 'system-ui, sans-serif');
  const digits = cssFamily('--font-doto', sans);
  await Promise.allSettled([document.fonts.load(`600 40px ${sans}`), document.fonts.load(`92px ${digits}`)]);
  const canvas = renderFactoryCard(model, shareUrl);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The card could not be exported.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `webacan-${model.domain}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
