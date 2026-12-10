import { DISCLOSURE, ogFacts, type OgFacts } from './og-card';
import { DEFAULT_VIEW, drawScene, type Finish } from './render';
import { buildScene, medianContentShare, sourceFromModel, type Scene } from './scene';
import type { FactoryModel } from './types';

export const CARD_WIDTH = 1600;
export const CARD_HEIGHT = 900;

const INK = '#000000';
const MUTED = '#4B5563';
const RULE = '#D1D5DB';
const MAP_SCALE = 2;
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

interface Fonts {
  sans: string;
  digits: string;
}

interface Fit {
  weight: string;
  family: string;
  start: number;
  floor: number;
  maxWidth: number;
}

interface Stat {
  label: string;
  value: string;
  detail?: string;
}

function cssFamily(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function fonts(): Fonts {
  const sans = cssFamily('--font-rethink', 'system-ui, sans-serif');
  return { sans, digits: cssFamily('--font-doto', sans) };
}

/** Waits for the brand faces, so card text does not fall back to a system font when exported. */
async function loadFonts(): Promise<void> {
  const f = fonts();
  await Promise.allSettled([document.fonts.load(`600 40px ${f.sans}`), document.fonts.load(`72px ${f.digits}`)]);
}

function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the card.');
  return ctx;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

function write(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left'): void {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

/** Writes text at the largest size from start down to floor that fits maxWidth. */
function fitWrite(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, fit: Fit, color: string, align: CanvasTextAlign = 'left'): void {
  const font = (size: number) => `${fit.weight} ${size}px ${fit.family}`;
  let size = fit.start;
  ctx.font = font(size);
  while (ctx.measureText(value).width > fit.maxWidth && size > fit.floor) {
    size -= 2;
    ctx.font = font(size);
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

/** Draws the live factory map at high resolution into a rectangle of the card. */
function drawMap(ctx: CanvasRenderingContext2D, scene: Scene, accent: string, finish: Finish, x: number, y: number, w: number, h: number): void {
  const layer = document.createElement('canvas');
  layer.width = Math.round(w * MAP_SCALE);
  layer.height = Math.round(h * MAP_SCALE);
  const layerCtx = contextOf(layer);
  layerCtx.setTransform(MAP_SCALE, 0, 0, MAP_SCALE, 0, 0);
  drawScene(layerCtx, scene, {
    width: w,
    height: h,
    view: DEFAULT_VIEW,
    camera: '76',
    finish,
    accent,
    selectedId: null,
    labels: true,
    running: false,
    time: 0,
    speed: 1,
  });
  ctx.drawImage(layer, x, y, w, h);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function statCell(ctx: CanvasRenderingContext2D, f: Fonts, stat: Stat, x: number, y: number, w: number, h: number): void {
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  write(ctx, stat.label, x + 22, y + 36, `600 16px ${MONO}`, MUTED);
  fitWrite(ctx, stat.value, x + 22, y + h - (stat.detail ? 44 : 22), { weight: '400', family: f.digits, start: 72, floor: 40, maxWidth: w - 44 }, INK);
  if (stat.detail) {
    fitWrite(ctx, stat.detail, x + 22, y + h - 20, { weight: '400', family: MONO, start: 15, floor: 12, maxWidth: w - 44 }, MUTED);
  }
}

function footer(ctx: CanvasRenderingContext2D, f: Fonts, shareUrl: string): void {
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(60, 796);
  ctx.lineTo(CARD_WIDTH - 60, 796);
  ctx.stroke();
  fitWrite(ctx, shareUrl, 60, 842, { weight: '400', family: MONO, start: 22, floor: 14, maxWidth: 900 }, INK);
  fitWrite(ctx, DISCLOSURE, CARD_WIDTH - 60, 842, { weight: '600', family: f.sans, start: 28, floor: 18, maxWidth: 560 }, INK, 'right');
}

function frame(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, CARD_WIDTH - 48, CARD_HEIGHT - 48);
}

function snapshotLine(model: FactoryModel): string {
  const built = new Date(model.builtAt);
  const day = Number.isNaN(built.getTime()) ? 'unknown date' : built.toISOString().slice(0, 10);
  return `Snapshot ${day} · ${model.source === 'preset' ? 'recorded preset' : 'live build'}`;
}

/** The single-site Factory Card: the live map on the left, the numbers from the stored model on the right. */
export function renderFactoryCard(model: FactoryModel, shareUrl: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = contextOf(canvas);
  const f = fonts();
  const facts: OgFacts = ogFacts(model);
  const totals = model.totals;
  const median = medianContentShare(model.pages);

  frame(ctx);
  write(ctx, 'WEBACAN · AGENT FACTORY MAP', 60, 84, `600 24px ${MONO}`, INK);
  drawMap(ctx, buildScene(sourceFromModel(model)), facts.accent, 'paper', 60, 130, 880, 600);
  write(ctx, snapshotLine(model), 60, 764, `18px ${MONO}`, MUTED);

  const right = 990;
  fitWrite(ctx, model.domain, right, 196, { weight: '600', family: f.sans, start: 96, floor: 40, maxWidth: 550 }, INK);
  ctx.fillStyle = facts.accent;
  ctx.fillRect(right, 216, 200, 12);

  write(ctx, 'AX GRADE', right, 268, `600 16px ${MONO}`, MUTED);
  write(ctx, model.ax.grade, right, 380, `600 120px ${f.sans}`, INK);
  const score = String(model.ax.score);
  write(ctx, score, right + 120, 380, `96px ${f.digits}`, INK);
  const scoreWidth = ctx.measureText(score).width;
  write(ctx, '/ 100', right + 120 + scoreWidth + 12, 380, `22px ${MONO}`, MUTED);

  const stats: Stat[] = [
    {
      label: 'Home page share',
      value: facts.home?.share ?? 'n/a',
      detail: facts.home ? `${count(facts.home.markdownChars)} of ${count(facts.home.htmlChars)} chars` : 'no home page read',
    },
    { label: 'Median page share', value: facts.median, detail: `across ${median.n} pages` },
    { label: 'URLs mapped (cap 100)', value: count(totals.urlsDiscovered), detail: `${model.map.sectors.length} sectors` },
    { label: 'Pages read', value: `${totals.pagesOk}/${totals.pagesTotal}`, detail: `${count(totals.creditsConsumed)} Context.dev credits` },
  ];
  stats.forEach((stat, i) => statCell(ctx, f, stat, right + (i % 2) * 285, 410 + Math.floor(i / 2) * 160, 265, 140));

  footer(ctx, f, shareUrl);
  return canvas;
}

function versusSide(ctx: CanvasRenderingContext2D, f: Fonts, model: FactoryModel, x: number): void {
  const facts = ogFacts(model);
  const width = 700;

  fitWrite(ctx, model.domain, x, 150, { weight: '600', family: f.sans, start: 64, floor: 36, maxWidth: width }, INK);
  ctx.fillStyle = facts.accent;
  ctx.fillRect(x, 170, 160, 10);

  write(ctx, 'AX GRADE', x, 226, `600 16px ${MONO}`, MUTED);
  write(ctx, facts.grade, x, 290, `600 56px ${f.sans}`, INK);
  write(ctx, String(facts.score), x + 70, 290, `56px ${f.digits}`, INK);
  const scoreWidth = ctx.measureText(String(facts.score)).width;
  write(ctx, '/ 100', x + 70 + scoreWidth + 12, 290, `18px ${MONO}`, MUTED);

  drawMap(ctx, buildScene(sourceFromModel(model)), facts.accent, 'paper', x, 320, width, 300);

  const stats: Stat[] = [
    { label: 'Home page share', value: facts.home?.share ?? 'n/a' },
    { label: 'Median page share', value: `${facts.median}` },
    { label: 'URLs mapped (cap 100)', value: count(model.totals.urlsDiscovered) },
  ];
  stats.forEach((stat, i) => statCell(ctx, f, stat, x + i * 240, 650, 220, 120));
}

/** The two-site Versus card: both maps and their headline numbers, side by side. */
export function renderVersusCard(first: FactoryModel, second: FactoryModel, shareUrl: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = contextOf(canvas);
  const f = fonts();

  frame(ctx);
  write(ctx, 'WEBACAN · VERSUS', 60, 84, `600 24px ${MONO}`, INK);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(CARD_WIDTH / 2, 120);
  ctx.lineTo(CARD_WIDTH / 2, 770);
  ctx.stroke();
  versusSide(ctx, f, first, 60);
  versusSide(ctx, f, second, CARD_WIDTH / 2 + 40);

  footer(ctx, f, shareUrl);
  return canvas;
}

function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The card could not be exported.'))), 'image/png');
  });
}

/** Renders the single-site card as a PNG once the brand fonts are ready. */
export async function factoryCardPng(model: FactoryModel, shareUrl: string): Promise<Blob> {
  await loadFonts();
  return canvasPng(renderFactoryCard(model, shareUrl));
}

/** Renders the Versus card as a PNG once the brand fonts are ready. */
export async function versusCardPng(first: FactoryModel, second: FactoryModel, shareUrl: string): Promise<Blob> {
  await loadFonts();
  return canvasPng(renderVersusCard(first, second, shareUrl));
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadFactoryCard(model: FactoryModel, shareUrl: string): Promise<void> {
  saveBlob(await factoryCardPng(model, shareUrl), `webacan-${model.domain}.png`);
}

export async function downloadVersusCard(first: FactoryModel, second: FactoryModel, shareUrl: string): Promise<void> {
  saveBlob(await versusCardPng(first, second, shareUrl), `webacan-versus-${first.domain}-${second.domain}.png`);
}
