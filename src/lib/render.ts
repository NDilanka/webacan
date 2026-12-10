// Canvas drawing for the factory map. It uses only the 2D context API and no DOM, so the same code
// runs on a page canvas or an OffscreenCanvas, including the Phase 3 card.
import { clamp, LATTICE, STAGES, TILE, type PlainSignal, type Scene, type SceneEdge, type SceneNode } from './scene';

export interface View {
  panX: number;
  panY: number;
  zoom: number;
}

/** Camera elevation in degrees, as on the prototype: 88 is near top-down, 50 shows the most height. */
export type Camera = '50' | '76' | '88';
export type Finish = 'paper' | 'dark';
export type DrawContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface DrawOptions {
  width: number;
  height: number;
  view: View;
  camera: Camera;
  finish: Finish;
  accent: string | null;
  selectedId: string | null;
  /** Hides stage titles and machine labels, for example at small sizes. */
  labels: boolean;
  running: boolean;
  /** Simulated seconds. Only advances while running. */
  time: number;
  speed: number;
}

export type FrameOptions = Pick<DrawOptions, 'width' | 'height' | 'view' | 'camera'>;

export const DEFAULT_VIEW: View = { panX: 0, panY: 0, zoom: 1 };
export const CAMERAS: readonly Camera[] = ['50', '76', '88'];
export const FINISHES: readonly Finish[] = ['paper', 'dark'];

const BLUE = '#2563EB';
const PASS = '#16A34A';
const STOP = '#DC2626';
const IDLE = '#9CA3AF';
const K = TILE * Math.SQRT2;
const UNIT = 16;
const FIT_PAD = 56;
const MIN_FIT = 0.2;
const MAX_FIT = 2.2;
const FRAME_BOX = { minCol: -10, maxCol: 11.5, minRow: -8, maxRow: 8, maxZ: 3 };

interface Palette {
  background: string;
  ink: string;
  grid: string;
  belt: string;
  run: string;
  shadow: string;
  stage: string;
  body: string;
  pill: string;
  pillInk: string;
  pillLine: string;
  selected: string;
  selectedInk: string;
  offTop: string;
  offLeft: string;
  offRight: string;
}

const PALETTES: Record<Finish, Palette> = {
  paper: {
    background: '#FFFFFF',
    ink: '#000000',
    grid: 'rgba(0, 0, 0, 0.065)',
    belt: 'rgba(0, 0, 0, 0.14)',
    run: BLUE,
    shadow: 'rgba(0, 0, 0, 0.08)',
    stage: '#4B5563',
    body: '#FFFFFF',
    pill: '#FFFFFF',
    pillInk: '#000000',
    pillLine: '#000000',
    selected: BLUE,
    selectedInk: '#FFFFFF',
    offTop: '#F3F4F6',
    offLeft: '#E5E7EB',
    offRight: '#FFFFFF',
  },
  dark: {
    background: '#0E1014',
    ink: '#E5E7EB',
    grid: 'rgba(255, 255, 255, 0.06)',
    belt: 'rgba(255, 255, 255, 0.16)',
    run: '#60A5FA',
    shadow: 'rgba(0, 0, 0, 0.5)',
    stage: '#9CA3AF',
    body: '#1B1E26',
    pill: '#161B22',
    pillInk: '#F0F6FC',
    pillLine: '#30363D',
    selected: BLUE,
    selectedInk: '#FFFFFF',
    offTop: '#2A2E37',
    offLeft: '#22262E',
    offRight: '#1B1E26',
  },
};

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(hex: string, toward: 'white' | 'black', amount: number): string {
  const [r, g, b] = rgb(hex);
  const target = toward === 'white' ? 255 : 0;
  const f = (c: number) => Math.round(c + (target - c) * amount);
  return `rgb(${f(r)}, ${f(g)}, ${f(b)})`;
}

function luminance(hex: string): number {
  const channel = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two hex colours. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Lowest contrast between label text and its pill, plain or selected. WCAG AA needs 4.5. */
export function labelContrast(finish: Finish): number {
  const p = PALETTES[finish];
  return Math.min(contrastRatio(p.pillInk, p.pill), contrastRatio(p.selectedInk, p.selected));
}

function validHex(value: string | null): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : BLUE;
}

function signalColor(signal: PlainSignal): string {
  if (signal === 'pass') return PASS;
  if (signal === 'stop') return STOP;
  return IDLE;
}

interface Faces {
  top: string;
  left: string;
  right: string;
}

function facesFor(node: SceneNode, accent: string, pal: Palette, finish: Finish): Faces {
  if (node.pending || !node.ok) return { top: pal.offTop, left: pal.offLeft, right: pal.offRight };
  if (finish === 'dark') {
    return { top: mix(accent, 'white', 0.2), left: mix(accent, 'black', 0.12), right: mix(accent, 'black', 0.38) };
  }
  return { top: mix(accent, 'white', 0.42), left: mix(accent, 'white', 0.14), right: '#FFFFFF' };
}

interface Projection {
  tilt: number;
  relief: number;
}

interface Pt {
  x: number;
  y: number;
}

interface Frame {
  proj: Projection;
  scale: number;
  ox: number;
  oy: number;
  sx: number;
  sy: number;
}

interface Paint {
  ctx: DrawContext;
  f: Frame;
  pal: Palette;
  finish: Finish;
  accent: string;
  running: boolean;
  time: number;
  speed: number;
  selectedId: string | null;
  lw: number;
}

function projectionFor(camera: Camera): Projection {
  const e = (Number(camera) * Math.PI) / 180;
  // Relief keeps at least half strength at 88 degrees, so silhouettes still read from above.
  return { tilt: Math.sin(e), relief: Math.max(Math.cos(e), 0.5) };
}

/** Plan position of grid point (x, y) at height z, before scale and pan. The azimuth is 45 degrees, as on the prototype. */
function plan(x: number, y: number, z: number, p: Projection): [number, number] {
  return [(x - y) * Math.SQRT1_2 * K, (x + y) * Math.SQRT1_2 * p.tilt * K - z * UNIT * p.relief];
}

function toPx(f: Frame, x: number, y: number, z: number): Pt {
  const [X, Y] = plan(x, y, z, f.proj);
  return { x: f.sx + f.scale * (X - f.ox), y: f.sy + f.scale * (Y - f.oy) };
}

/** Fits the scene into the canvas. The fixed frame box keeps the view steady while a build streams in. */
function frameFor(scene: Scene, opts: FrameOptions): Frame {
  const proj = projectionFor(opts.camera);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const take = (x0: number, x1: number, y0: number, y1: number, z: number): void => {
    for (const x of [x0, x1]) {
      for (const y of [y0, y1]) {
        const [X, Y] = plan(x, y, z, proj);
        minX = Math.min(minX, X);
        maxX = Math.max(maxX, X);
        minY = Math.min(minY, Y);
        maxY = Math.max(maxY, Y);
      }
    }
  };
  const frame = FRAME_BOX;
  take(frame.minCol, frame.maxCol, frame.minRow, frame.maxRow, 0);
  take(frame.minCol, frame.maxCol, frame.minRow, frame.maxRow, frame.maxZ);
  for (const node of scene.nodes) {
    const half = node.span / 2;
    take(node.col - half, node.col + half, node.row - half, node.row + half, 0);
    take(node.col - half, node.col + half, node.row - half, node.row + half, node.height + 0.8);
  }
  const fit = clamp(
    Math.min((opts.width - 2 * FIT_PAD) / (maxX - minX), (opts.height - 2 * FIT_PAD) / (maxY - minY)),
    MIN_FIT,
    MAX_FIT,
  );
  return {
    proj,
    scale: fit * opts.view.zoom,
    ox: (minX + maxX) / 2,
    oy: (minY + maxY) / 2,
    sx: opts.width / 2 + opts.view.panX,
    sy: opts.height / 2 + opts.view.panY,
  };
}

interface Box3 {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

interface Foot {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function footOf(node: SceneNode, inset = 0): Foot {
  const half = node.span / 2 - inset;
  return { x0: node.col - half, x1: node.col + half, y0: node.row - half, y1: node.row + half };
}

function ground(f: Frame, x0: number, x1: number, y0: number, y1: number): Pt[] {
  return [toPx(f, x0, y0, 0), toPx(f, x1, y0, 0), toPx(f, x1, y1, 0), toPx(f, x0, y1, 0)];
}

function trace(ctx: DrawContext, pts: Pt[], closed: boolean): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

/** Fills and/or strokes a closed polygon. */
function shape(ctx: DrawContext, pts: Pt[], fill: string | null, stroke: string | null, lw: number): void {
  trace(ctx, pts, true);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/** Draws an upright block. Only the faces toward the viewer show: the +col and +row sides. */
function drawBox(ctx: DrawContext, f: Frame, b: Box3, faces: Faces, ink: string, lw: number): void {
  const at = (x: number, y: number, z: number): Pt => toPx(f, x, y, z);
  shape(ctx, [at(b.x0, b.y1, b.z0), at(b.x1, b.y1, b.z0), at(b.x1, b.y1, b.z1), at(b.x0, b.y1, b.z1)], faces.left, ink, lw);
  shape(ctx, [at(b.x1, b.y0, b.z0), at(b.x1, b.y1, b.z0), at(b.x1, b.y1, b.z1), at(b.x1, b.y0, b.z1)], faces.right, ink, lw);
  shape(ctx, [at(b.x0, b.y0, b.z1), at(b.x1, b.y0, b.z1), at(b.x1, b.y1, b.z1), at(b.x0, b.y1, b.z1)], faces.top, ink, lw);
}

interface Run {
  edge: SceneEdge;
  index: number;
  pts: Pt[];
  cum: number[];
  total: number;
}

function runOf(edge: SceneEdge, index: number, f: Frame): Run | null {
  if (edge.path.length < 2) return null;
  const pts = edge.path.map(([c, r]) => toPx(f, (c + 0.5) / LATTICE, (r + 0.5) / LATTICE, 0));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return { edge, index, pts, cum, total: cum[cum.length - 1] || 1 };
}

/** Point a fraction t (0 to 1) of the way along a run. */
function pointAt(run: Run, t: number): Pt {
  const target = t * run.total;
  let i = 1;
  while (i < run.cum.length - 1 && run.cum[i] < target) i++;
  const len = run.cum[i] - run.cum[i - 1] || 1;
  const k = clamp((target - run.cum[i - 1]) / len, 0, 1);
  const a = run.pts[i - 1];
  const b = run.pts[i];
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
function px(p: Paint, base: number): number {
  return base * clamp(p.f.scale, 0.6, 1.6);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function dot(ctx: DrawContext, at: Pt, radius: number, fill: string): void {
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function column(x: number, y: number, half: number, z0: number, z1: number): Box3 {
  return { x0: x - half, x1: x + half, y0: y - half, y1: y + half, z0, z1 };
}

function plinth(node: SceneNode, inset: number, height: number): Box3 {
  const foot = footOf(node, inset);
  return { x0: foot.x0, x1: foot.x1, y0: foot.y0, y1: foot.y1, z0: 0, z1: height };
}

const LEGS: ReadonlyArray<readonly [number, number]> = [
  [-0.35, -0.35],
  [0.35, -0.35],
  [0.35, 0.35],
  [-0.35, 0.35],
];

// Each silhouette is built from boxes, poles and lamps so the six kinds read apart at a glance.

function drawGate(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  drawBox(ctx, f, plinth(node, 0.1, 0.3), faces, pal.ink, lw);
  drawBox(ctx, f, column(cx - 0.8, cy, 0.14, 0.3, h), faces, pal.ink, lw);
  drawBox(ctx, f, column(cx + 0.8, cy, 0.14, 0.3, h), faces, pal.ink, lw);
  drawBox(ctx, f, { x0: cx - 0.95, x1: cx + 0.95, y0: cy - 0.14, y1: cy + 0.14, z0: h - 0.45, z1: h }, faces, pal.ink, lw);
  dot(ctx, toPx(f, cx, cy, h + 0.25), px(p, 4), node.ok ? BLUE : IDLE);
}

function drawBeacon(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  drawBox(ctx, f, plinth(node, 0.1, 0.25), faces, pal.ink, lw);
  drawBox(ctx, f, column(cx, cy, 0.08, 0.25, h), faces, pal.ink, lw);
  const lamp = toPx(f, cx, cy, h + 0.1);
  if (p.running && node.lamp) {
    const phase = (p.time * p.speed * 0.6) % 1;
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, px(p, 4 + 14 * phase), 0, Math.PI * 2);
    ctx.strokeStyle = rgba(BLUE, 0.6 * (1 - phase));
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  dot(ctx, lamp, px(p, 4), node.lamp ? BLUE : IDLE);
}

function drawMine(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  drawBox(ctx, f, plinth(node, 0.08, h), faces, pal.ink, lw);
  const apex = toPx(f, cx, cy, h + 1.5);
  for (const [dx, dy] of LEGS) {
    trace(ctx, [toPx(f, cx + dx, cy + dy, h), apex], false);
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = lw * 1.3;
    ctx.stroke();
  }
  drawBox(ctx, f, column(cx, cy, 0.16, h + 1.35, h + 1.55), faces, pal.ink, lw);
}

function drawSmelter(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  drawBox(ctx, f, plinth(node, 0.2, h), faces, pal.ink, lw);
  drawBox(ctx, f, column(cx + 0.45, cy - 0.45, 0.2, h, h + 1.1), faces, pal.ink, lw);
  dot(ctx, toPx(f, cx, cy + node.span / 2 - 0.2, h * 0.5), px(p, 4.5), signalColor(node.signal));
  dot(ctx, toPx(f, cx, cy + node.span / 2 - 0.2, h * 0.5), px(p, 2), pal.ink);
}

function drawRefinery(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  const foot = footOf(node, 0.25);
  drawBox(ctx, f, plinth(node, 0.25, h), faces, pal.ink, lw);
  const z0 = h * 0.4;
  const z1 = h * 0.7;
  const y = foot.y1;
  shape(
    ctx,
    [toPx(f, foot.x0 + 0.3, y, z0), toPx(f, foot.x1 - 0.3, y, z0), toPx(f, foot.x1 - 0.3, y, z1), toPx(f, foot.x0 + 0.3, y, z1)],
    node.lamp ? BLUE : IDLE,
    pal.ink,
    lw * 0.8,
  );
  if (node.ok && node.crate > 0) {
    const s = 0.25 + 0.5 * node.crate;
    const x0 = foot.x1 + 0.35;
    drawBox(ctx, f, { x0, x1: x0 + s, y0: cy - s / 2, y1: cy + s / 2, z0: 0, z1: s }, faces, pal.ink, lw);
  }
}

function drawAssembler(p: Paint, node: SceneNode, faces: Faces): void {
  const { ctx, f, pal, lw } = p;
  const cx = node.col;
  const cy = node.row;
  const h = node.height;
  const foot = footOf(node, 0.2);
  drawBox(ctx, f, plinth(node, 0.2, h), faces, pal.ink, lw);
  const apex = toPx(f, cx, cy, h + 0.9);
  const rim = (x: number, y: number): Pt => toPx(f, x, y, h);
  shape(ctx, [rim(foot.x1, foot.y0), rim(foot.x1, foot.y1), apex], faces.right, pal.ink, lw);
  shape(ctx, [rim(foot.x0, foot.y1), rim(foot.x1, foot.y1), apex], faces.left, pal.ink, lw);
}

function drawNode(p: Paint, node: SceneNode): void {
  const faces = facesFor(node, p.accent, p.pal, p.finish);
  switch (node.kind) {
    case 'gate':
      drawGate(p, node, faces);
      break;
    case 'beacon':
      drawBeacon(p, node, faces);
      break;
    case 'mine':
      drawMine(p, node, faces);
      break;
    case 'smelter':
      drawSmelter(p, node, faces);
      break;
    case 'refinery':
      drawRefinery(p, node, faces);
      break;
    case 'assembler':
      drawAssembler(p, node, faces);
      break;
  }
  if (node.id === p.selectedId) {
    const foot = footOf(node, -0.1);
    trace(p.ctx, ground(p.f, foot.x0, foot.x1, foot.y0, foot.y1), true);
    p.ctx.strokeStyle = p.pal.selected;
    p.ctx.lineWidth = p.lw * 2;
    p.ctx.stroke();
  }
}

/** Points shifted sideways by d pixels, used for the plain-fetch lane beside a belt. */
function offsetPts(pts: Pt[], d: number): Pt[] {
  return pts.map((at, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: at.x - (dy / len) * d, y: at.y + (dx / len) * d };
  });
}

function drawBelts(p: Paint, runs: Run[], byId: Map<string, SceneNode>): void {
  const { ctx, pal, f, time, running, speed } = p;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const run of runs) {
    const width = (1.5 + run.edge.width * 1.2) * clamp(f.scale, 0.6, 1.4);
    trace(ctx, run.pts, false);
    ctx.strokeStyle = pal.belt;
    ctx.lineWidth = width + 2;
    ctx.setLineDash([]);
    ctx.stroke();
    trace(ctx, run.pts, false);
    ctx.strokeStyle = pal.run;
    ctx.lineWidth = width;
    ctx.setLineDash([4, 6]);
    ctx.lineDashOffset = running ? -time * speed * 12 : 0;
    ctx.stroke();
    const target = byId.get(run.edge.to);
    if (target?.kind === 'smelter') {
      trace(ctx, offsetPts(run.pts, width * 0.9 + 2), false);
      ctx.strokeStyle = signalColor(target.signal);
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.stroke();
    }
    for (let k = 0; k < 2; k++) {
      const t = (k / 2 + run.index * 0.37 + (running ? time * speed * 0.08 : 0)) % 1;
      dot(ctx, pointAt(run, t), px(p, 2.6), pal.run);
    }
  }
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
}

const LABEL_FONT = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const STAGE_FONT = '600 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const LABEL_GAP = 4;
const LABEL_RADIUS = 4;

function pillPath(ctx: DrawContext, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Label pill on the side the layout reserved. A pushed-out label keeps its stacking shift in screen pixels. */
function drawLabel(p: Paint, node: SceneNode): void {
  const { ctx, f, pal } = p;
  const box = node.labelBox;
  const half = node.span / 2;
  const h = box.y1 - box.y0;
  const w = box.x1 - box.x0;
  const above = box.y0 < node.row * TILE;
  const reserved = above ? (node.row - half) * TILE - h - LABEL_GAP : (node.row + half) * TILE + LABEL_GAP;
  const shift = above ? reserved - box.y0 : box.y0 - reserved;
  const anchor = above ? toPx(f, node.col, node.row - half, node.height) : toPx(f, node.col, node.row + half, 0);
  const x = anchor.x - w / 2;
  const y = above ? anchor.y - LABEL_GAP - h - shift : anchor.y + LABEL_GAP + shift;
  const selected = node.id === p.selectedId;
  pillPath(ctx, x, y, w, h, LABEL_RADIUS);
  ctx.fillStyle = selected ? pal.selected : pal.pill;
  ctx.fill();
  if (!selected) {
    ctx.strokeStyle = pal.pillLine;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = selected ? pal.selectedInk : pal.pillInk;
  ctx.fillText(node.label, x + w / 2, y + h / 2);
}

function drawStages(p: Paint): void {
  const { ctx, f, pal } = p;
  ctx.font = STAGE_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = pal.stage;
  for (const stage of STAGES) {
    const at = toPx(f, stage.u, FRAME_BOX.minRow, 0);
    ctx.fillText(stage.label, at.x, at.y - 8);
  }
}

function drawGrid(p: Paint): void {
  const { ctx, f, pal } = p;
  ctx.beginPath();
  for (let c = FRAME_BOX.minCol; c <= FRAME_BOX.maxCol; c++) {
    const a = toPx(f, c, FRAME_BOX.minRow, 0);
    const b = toPx(f, c, FRAME_BOX.maxRow, 0);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  for (let r = FRAME_BOX.minRow; r <= FRAME_BOX.maxRow; r++) {
    const a = toPx(f, FRAME_BOX.minCol, r, 0);
    const b = toPx(f, FRAME_BOX.maxCol, r, 0);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Machines are drawn back to front, so the ones nearer the viewer (larger col + row) paint last. */
function drawOrder(nodes: SceneNode[]): SceneNode[] {
  return [...nodes].sort((a, b) => a.col + a.row - (b.col + b.row) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function boundsOf(f: Frame, node: SceneNode): { x0: number; y0: number; x1: number; y1: number } {
  const foot = footOf(node);
  const pts: Pt[] = [];
  for (const x of [foot.x0, foot.x1]) {
    for (const y of [foot.y0, foot.y1]) {
      pts.push(toPx(f, x, y, 0), toPx(f, x, y, node.height + 1.6));
    }
  }
  return {
    x0: Math.min(...pts.map((at) => at.x)),
    y0: Math.min(...pts.map((at) => at.y)),
    x1: Math.max(...pts.map((at) => at.x)),
    y1: Math.max(...pts.map((at) => at.y)),
  };
}

/** Id of the machine under a point in CSS pixels, or null. Labels are not hit-tested. */
export function hitTest(scene: Scene, opts: FrameOptions, x: number, y: number): string | null {
  const f = frameFor(scene, opts);
  let hit: string | null = null;
  for (const node of drawOrder(scene.nodes)) {
    const b = boundsOf(f, node);
    if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) hit = node.id;
  }
  return hit;
}

/** Screen position of a machine's centre in CSS pixels, or null when the id is not in the scene. */
export function nodeCenter(scene: Scene, opts: FrameOptions, id: string): { x: number; y: number } | null {
  const node = scene.nodes.find((candidate) => candidate.id === id);
  if (!node) return null;
  return toPx(frameFor(scene, opts), node.col, node.row, node.height / 2);
}

/**
 * Paints the whole scene into a context sized width x height in CSS pixels. The caller sets any
 * device-pixel scale first. It touches no DOM, so it also runs on an OffscreenCanvas.
 */
export function drawScene(ctx: DrawContext, scene: Scene, opts: DrawOptions): void {
  const pal = PALETTES[opts.finish];
  const f = frameFor(scene, opts);
  ctx.save();
  ctx.fillStyle = pal.background;
  ctx.fillRect(0, 0, opts.width, opts.height);
  const p: Paint = {
    ctx,
    f,
    pal,
    finish: opts.finish,
    accent: validHex(opts.accent),
    running: opts.running,
    time: opts.time,
    speed: opts.speed,
    selectedId: opts.selectedId,
    lw: clamp(f.scale, 0.8, 1.5),
  };
  const order = drawOrder(scene.nodes);
  const byId = new Map(scene.nodes.map((node) => [node.id, node] as const));
  drawGrid(p);
  if (opts.labels) drawStages(p);
  for (const node of order) {
    const foot = footOf(node, -0.12);
    shape(ctx, ground(f, foot.x0, foot.x1, foot.y0, foot.y1), pal.shadow, null, 0);
  }
  const runs: Run[] = [];
  scene.edges.forEach((edge, index) => {
    const run = runOf(edge, index, f);
    if (run) runs.push(run);
  });
  drawBelts(p, runs, byId);
  for (const node of order) drawNode(p, node);
  if (opts.labels) {
    for (const node of order) drawLabel(p, node);
  }
  ctx.restore();
}
