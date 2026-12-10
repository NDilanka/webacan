import type { Scene, SceneNode } from './scene';

export interface View {
  panX: number;
  panY: number;
  zoom: number;
}

export interface DrawOptions {
  time: number;
  speed: number;
  running: boolean;
  accent: string | null;
  selectedId: string | null;
}

const TILE = 36;
const BOX_R = 20;
const UNIT = 16;
const INK = '#000000';
const PAPER = '#FFFFFF';
const BLUE = '#2563EB';
const GRID_RANGE = 13;
const HEIGHT: Record<SceneNode['kind'], number> = {
  gate: 2.3,
  mine: 1.35,
  smelter: 1.85,
  refinery: 1.5,
  assembler: 2.0,
};

function iso(col: number, row: number): { x: number; y: number } {
  return { x: (col - row) * TILE, y: (col + row) * TILE * 0.5 };
}

function fitScale(w: number, h: number): number {
  return Math.min(1.08, Math.max(0.45, Math.min(w / 840, h / 430)));
}

export function toScreen(col: number, row: number, view: View, w: number, h: number): { x: number; y: number } {
  const p = iso(col, row);
  const s = view.zoom * fitScale(w, h);
  return {
    x: w / 2 + view.panX + s * p.x,
    y: h / 2 + view.panY + s * p.y + 12 * s,
  };
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function tint(hex: string, toward: 'white' | 'black', amount: number): string {
  const [r, g, b] = rgb(hex);
  const target = toward === 'white' ? 255 : 0;
  const f = (c: number) => Math.round(c + (target - c) * amount);
  return `rgb(${f(r)}, ${f(g)}, ${f(b)})`;
}

function validHex(value: string | null): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : BLUE;
}

function path(ctx: CanvasRenderingContext2D, points: Array<[number, number]>): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, view: View): void {
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.065)';
  ctx.lineWidth = 1;
  for (let i = -GRID_RANGE; i <= GRID_RANGE; i++) {
    const a = toScreen(i, -GRID_RANGE, view, w, h);
    const b = toScreen(i, GRID_RANGE, view, w, h);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    const c = toScreen(-GRID_RANGE, i, view, w, h);
    const d = toScreen(GRID_RANGE, i, view, w, h);
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.stroke();
  }
}

function drawStageHeaders(ctx: CanvasRenderingContext2D, w: number, h: number, view: View): void {
  const s = view.zoom * fitScale(w, h);
  if (s < 0.5) return;
  const stages: Array<[number, string]> = [
    [-4.4, '01 · GATE & BRAND'],
    [-1.85, '02 · URL MINES'],
    [0.55, '03 · SMELTERS'],
    [2.55, '04 · REFINERIES'],
    [4.55, '05 · ASSEMBLERS'],
  ];
  const size = Math.round(Math.min(12, Math.max(9, 10 * s)));
  ctx.font = `600 ${size}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  for (const [u, title] of stages) {
    const p = toScreen(u - 6.0, -6.0 - u, view, w, h);
    ctx.fillText(title, p.x, p.y);
  }
}

function drawBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  kind: SceneNode['kind'],
  fills: { top: string; left: string; right: string },
  selected: boolean
): void {
  const hw = BOX_R * s;
  const hh = BOX_R * 0.5 * s;
  const height = HEIGHT[kind];
  const topY = y - UNIT * height * s;

  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
  path(ctx, [
    [x, y - hh + 4 * s],
    [x + hw + 5 * s, y + 4 * s],
    [x, y + hh + 6 * s],
    [x - hw + 2 * s, y + 4 * s],
  ]);
  ctx.fill();

  ctx.lineWidth = Math.max(1.1, 1.35 * s);
  ctx.strokeStyle = INK;
  ctx.lineJoin = 'round';

  path(ctx, [[x - hw, topY], [x, topY + hh], [x, y + hh], [x - hw, y]]);
  ctx.fillStyle = fills.left;
  ctx.fill();
  ctx.stroke();

  path(ctx, [[x, topY + hh], [x + hw, topY], [x + hw, y], [x, y + hh]]);
  ctx.fillStyle = fills.right;
  ctx.fill();
  ctx.stroke();

  path(ctx, [[x, topY - hh], [x + hw, topY], [x, topY + hh], [x - hw, topY]]);
  ctx.fillStyle = fills.top;
  ctx.fill();
  ctx.stroke();

  // Subtle architectural detail per machine type
  if (kind === 'gate') {
    ctx.beginPath();
    ctx.moveTo(x, topY);
    ctx.lineTo(x, topY - 14 * s);
    ctx.stroke();
    ctx.fillStyle = BLUE;
    ctx.beginPath();
    ctx.arc(x, topY - 15 * s, 3 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'smelter' || kind === 'refinery') {
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.ellipse(x, topY, hw * 0.42, hh * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'assembler') {
    ctx.fillStyle = BLUE;
    path(ctx, [
      [x, topY - hh * 0.42],
      [x + hw * 0.42, topY],
      [x, topY + hh * 0.42],
      [x - hw * 0.42, topY],
    ]);
    ctx.fill();
    ctx.stroke();
  }

  if (selected) {
    const grow = 6 * s;
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 2.6 * s;
    path(ctx, [
      [x, topY - hh - grow],
      [x + hw + grow, topY],
      [x, topY + hh + grow],
      [x - hw - grow, topY],
    ]);
    ctx.stroke();
  }
}

function drawKeycapLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, s: number, selected: boolean): void {
  const size = Math.round(Math.min(12, Math.max(9, 10 * s)));
  ctx.font = `600 ${size}px ui-monospace, Menlo, Consolas, monospace`;
  const upper = text.toUpperCase();
  const metrics = ctx.measureText(upper);
  const padX = 6 * s;
  const boxW = metrics.width + padX * 2;
  const boxH = size + 6 * s;
  const rx = x - boxW / 2;
  const ry = y - boxH;
  const rad = 5 * s;

  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, rad);
  ctx.fillStyle = selected ? BLUE : 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, 1.1 * s);
  ctx.strokeStyle = selected ? BLUE : 'rgba(0, 0, 0, 0.75)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = selected ? PAPER : INK;
  ctx.fillText(upper, x, ry + boxH / 2 + 0.5);
}

// Compute a clean isometric L-shaped belt polyline through a midpoint corner.
function beltPoints(
  a: SceneNode,
  b: SceneNode,
  view: View,
  w: number,
  h: number
): Array<{ x: number; y: number }> {
  const pa = toScreen(a.col, a.row, view, w, h);
  const pb = toScreen(b.col, b.row, view, w, h);
  const midCol = (a.col + b.col) / 2;
  const elbow = toScreen(midCol, a.row + (b.row - a.row) * 0.15, view, w, h);
  return [pa, elbow, pb];
}

function pointAlong(pts: Array<{ x: number; y: number }>, t: number): { x: number; y: number } {
  const d0 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  const d1 = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
  const total = d0 + d1 || 1;
  const dist = t * total;
  if (dist <= d0) {
    const f = d0 ? dist / d0 : 0;
    return { x: pts[0].x + (pts[1].x - pts[0].x) * f, y: pts[0].y + (pts[1].y - pts[0].y) * f };
  }
  const f = d1 ? (dist - d0) / d1 : 0;
  return { x: pts[1].x + (pts[2].x - pts[1].x) * f, y: pts[1].y + (pts[2].y - pts[1].y) * f };
}

function drawCrawlerBot(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, accent: string): void {
  const r = 4.2 * s;
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1, 1.1 * s);
  ctx.beginPath();
  ctx.roundRect(x - r, y - r * 1.2, r * 2, r * 1.6, 2 * s);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(x - r * 0.55, y - r * 0.75, r * 1.1, r * 0.55);
}

export function nodeCenter(node: SceneNode, view: View, w: number, h: number): { x: number; y: number } {
  const p = toScreen(node.col, node.row, view, w, h);
  const s = view.zoom * fitScale(w, h);
  return { x: p.x, y: p.y - UNIT * HEIGHT[node.kind] * s * 0.5 };
}

export function hitTest(scene: Scene, view: View, w: number, h: number, px: number, py: number): string | null {
  const s = view.zoom * fitScale(w, h);
  let best: { id: string; distance: number } | null = null;
  for (const node of scene.nodes) {
    const c = nodeCenter(node, view, w, h);
    const radius = BOX_R * s * 1.45;
    const distance = Math.hypot(px - c.x, py - c.y);
    if (distance <= radius && (!best || distance < best.distance)) best = { id: node.id, distance };
  }
  return best?.id ?? null;
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: Scene,
  view: View,
  opts: DrawOptions
): void {
  const s = view.zoom * fitScale(w, h);
  const accent = validHex(opts.accent);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  drawGrid(ctx, w, h, view);
  drawStageHeaders(ctx, w, h, view);

  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const pos = new Map(scene.nodes.map((n) => [n.id, toScreen(n.col, n.row, view, w, h)]));
  const edgePaths: Array<Array<{ x: number; y: number }>> = [];

  // Pass 1: Isometric conveyor tracks
  scene.edges.forEach((edge, i) => {
    const na = byId.get(edge.from);
    const nb = byId.get(edge.to);
    if (!na || !nb) return;
    const pts = beltPoints(na, nb, view, w, h);
    edgePaths.push(pts);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.lineWidth = Math.max(2, 4.5 * s);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.stroke();

    ctx.strokeStyle = opts.running ? BLUE : 'rgba(37, 99, 235, 0.45)';
    ctx.lineWidth = Math.max(1.2, 2 * s);
    ctx.setLineDash([7 * s, 9 * s]);
    ctx.lineDashOffset = opts.running ? -opts.time * opts.speed * 42 * s + i * 3 : 0;
    ctx.stroke();
    ctx.setLineDash([]);
  });

  // Pass 2: Autonomous crawler bots riding conveyors
  for (let i = 0; i < edgePaths.length; i++) {
    const pts = edgePaths[i];
    const bots = i < 6 ? 1 : 2;
    for (let k = 0; k < bots; k++) {
      const t = ((opts.running ? opts.time * opts.speed * 0.16 : 0.35) + i * 0.23 + k * 0.5) % 1;
      const pt = pointAlong(pts, t);
      drawCrawlerBot(ctx, pt.x, pt.y - 3 * s, s, accent);
    }
  }

  // Pass 3: Isometric factory machines back-to-front
  const ordered = [...scene.nodes].sort((a, b) => a.col + a.row - (b.col + b.row) || a.col - b.col);
  for (const node of ordered) {
    const p = pos.get(node.id);
    if (!p) continue;
    const fills = node.ok
      ? { top: tint(accent, 'white', 0.42), left: tint(accent, 'white', 0.14), right: PAPER }
      : { top: '#F3F4F6', left: '#E5E7EB', right: PAPER };
    drawBox(ctx, p.x, p.y, s, node.kind, fills, node.id === opts.selectedId);
  }

  // Pass 4: Keycap pill labels drawn above everything so no box occludes text
  for (const node of ordered) {
    const p = pos.get(node.id);
    if (!p) continue;
    const labelY = p.y - UNIT * HEIGHT[node.kind] * s - BOX_R * 0.5 * s - (node.kind === 'gate' ? 18 : 6) * s;
    drawKeycapLabel(ctx, node.label, p.x, labelY, s, node.id === opts.selectedId);
  }
}
