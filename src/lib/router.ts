// Orthogonal belt router on an integer lattice. Each lattice cell is one step of the scene grid.
// Deterministic A* over (cell, heading) states: a turn costs extra, crossing another belt costs
// more, and a belt may share a trunk with a belt that runs the same way.
export const BELT_STEP = 8;
export const TURN_COST = 24;
export const CROSS_COST = 60;
export const OVERLAP_COST = 400;
export const TRUNK_BONUS = 4;
export const CLEARANCE_COST = 6;

const HEADINGS = 5;
const NO_HEADING = 4;
const MOVES: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const MARGIN = 3;
const UNREACHED = 0x3fffffff;
// A trunk step can cost BELT_STEP - TRUNK_BONUS, so the heuristic must not assume more.
const MIN_STEP = BELT_STEP - TRUNK_BONUS;

export interface RouteRect {
  c: number;
  r: number;
  w: number;
  h: number;
}

export interface RouteRequest {
  id: string;
  from: RouteRect;
  to: RouteRect;
}

export interface RoutedBelt {
  id: string;
  /** Cells from the start port to the goal port, as [col, row]. Empty when no route exists. */
  cells: Array<[number, number]>;
  turns: number;
}

export interface RouteOptions {
  /** Extra cost for entering a cell, for example a label keep-out zone. Must be a non-negative integer. */
  penalty?: (col: number, row: number) => number;
}

class MinHeap {
  private keys: number[] = [];
  private values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    this.keys.push(key);
    this.values.push(value);
    let i = this.keys.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.values[0];
    const lastKey = this.keys.pop() as number;
    const lastValue = this.values.pop() as number;
    if (this.keys.length > 0) {
      this.keys[0] = lastKey;
      this.values[0] = lastValue;
      this.siftDown(0);
    }
    return top;
  }

  private before(a: number, b: number): boolean {
    if (this.keys[a] !== this.keys[b]) return this.keys[a] < this.keys[b];
    return this.values[a] < this.values[b];
  }

  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
    [this.values[a], this.values[b]] = [this.values[b], this.values[a]];
  }

  private siftDown(start: number): void {
    let i = start;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let best = i;
      if (left < this.keys.length && this.before(left, best)) best = left;
      if (right < this.keys.length && this.before(right, best)) best = right;
      if (best === i) return;
      this.swap(i, best);
      i = best;
    }
  }
}

const DIR_BIT = [1, 2, 4, 8];
// A bit set here means a belt already runs through this cell at right angles.
const PERP_BITS = [0b1010, 0b0101, 0b1010, 0b0101];
const MAX_EXPANSIONS = 400000;

interface Bounds {
  minC: number;
  minR: number;
  maxC: number;
  maxR: number;
}

function boundsOf(blocks: RouteRect[], requests: RouteRequest[]): Bounds {
  let minC = Infinity;
  let minR = Infinity;
  let maxC = -Infinity;
  let maxR = -Infinity;
  const take = (rect: RouteRect): void => {
    minC = Math.min(minC, rect.c - 1);
    minR = Math.min(minR, rect.r - 1);
    maxC = Math.max(maxC, rect.c + rect.w);
    maxR = Math.max(maxR, rect.r + rect.h);
  };
  for (const block of blocks) take(block);
  for (const request of requests) {
    take(request.from);
    take(request.to);
  }
  if (!Number.isFinite(minC)) return { minC: 0, minR: 0, maxC: 0, maxR: 0 };
  return { minC: minC - MARGIN, minR: minR - MARGIN, maxC: maxC + MARGIN, maxR: maxR + MARGIN };
}

/** Cells just outside a rectangle's four sides. Corners are skipped because belts move orthogonally. */
function ringCells(rect: RouteRect): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  for (let c = rect.c; c < rect.c + rect.w; c++) {
    ring.push([c, rect.r - 1]);
    ring.push([c, rect.r + rect.h]);
  }
  for (let r = rect.r; r < rect.r + rect.h; r++) {
    ring.push([rect.c - 1, r]);
    ring.push([rect.c + rect.w, r]);
  }
  return ring;
}

/** Manhattan distance from a cell to the nearest cell inside a rectangle. */
function distanceToRect(c: number, r: number, rect: RouteRect): number {
  const nearC = Math.min(Math.max(c, rect.c), rect.c + rect.w - 1);
  const nearR = Math.min(Math.max(r, rect.r), rect.r + rect.h - 1);
  return Math.abs(c - nearC) + Math.abs(r - nearR);
}
/**
 * Routes one belt per request, in request order, around the solid blocks. Earlier belts make later
 * ones cheaper to share (trunks) and dearer to cross. The result depends only on the inputs.
 */
export function routeBelts(blocks: RouteRect[], requests: RouteRequest[], options: RouteOptions = {}): RoutedBelt[] {
  const bounds = boundsOf(blocks, requests);
  const cols = bounds.maxC - bounds.minC + 1;
  const rows = bounds.maxR - bounds.minR + 1;
  const cellCount = cols * rows;
  const inside = (c: number, r: number): boolean =>
    c >= bounds.minC && c <= bounds.maxC && r >= bounds.minR && r <= bounds.maxR;
  const indexOf = (c: number, r: number): number => (r - bounds.minR) * cols + (c - bounds.minC);

  const solid = new Uint8Array(cellCount);
  for (const block of blocks) {
    for (let r = block.r; r < block.r + block.h; r++) {
      for (let c = block.c; c < block.c + block.w; c++) {
        if (inside(c, r)) solid[indexOf(c, r)] = 1;
      }
    }
  }

  const near = new Uint8Array(cellCount);
  const extra = new Int32Array(cellCount);
  for (let r = bounds.minR; r <= bounds.maxR; r++) {
    for (let c = bounds.minC; c <= bounds.maxC; c++) {
      const i = indexOf(c, r);
      for (const [dc, dr] of MOVES) {
        if (inside(c + dc, r + dr) && solid[indexOf(c + dc, r + dr)]) {
          near[i] = 1;
          break;
        }
      }
      if (options.penalty) extra[i] = Math.max(0, Math.floor(options.penalty(c, r)));
    }
  }

  const usage = new Uint8Array(cellCount);
  const goal = new Uint8Array(cellCount);
  const closed = new Uint8Array(cellCount * HEADINGS);
  const dist = new Int32Array(cellCount * HEADINGS);
  const parent = new Int32Array(cellCount * HEADINGS);

  const stepCost = (i: number, d: number, from: number): number => {
    let cost = usage[i] & DIR_BIT[d] ? MIN_STEP : BELT_STEP;
    if (usage[i] & PERP_BITS[d]) cost += CROSS_COST;
    if (usage[i] & DIR_BIT[(d + 2) % 4]) cost += OVERLAP_COST;
    if (from !== NO_HEADING && from !== d) cost += TURN_COST;
    if (near[i]) cost += CLEARANCE_COST;
    return cost + extra[i];
  };

  const routeOne = (request: RouteRequest): RoutedBelt => {
    const starts = ringCells(request.from).filter(([c, r]) => inside(c, r) && !solid[indexOf(c, r)]);
    const goals = ringCells(request.to).filter(([c, r]) => inside(c, r) && !solid[indexOf(c, r)]);
    if (starts.length === 0 || goals.length === 0) return { id: request.id, cells: [], turns: 0 };
    goal.fill(0);
    for (const [c, r] of goals) goal[indexOf(c, r)] = 1;
    closed.fill(0);
    dist.fill(UNREACHED);
    const heap = new MinHeap();
    const heuristic = (c: number, r: number): number => Math.max(0, distanceToRect(c, r, request.to) - 1) * MIN_STEP;
    for (const [c, r] of starts) {
      const i = indexOf(c, r);
      const s = i * HEADINGS + NO_HEADING;
      dist[s] = extra[i];
      parent[s] = -1;
      heap.push(extra[i] + heuristic(c, r), s);
    }

    let found = -1;
    let expansions = 0;
    while (heap.size > 0) {
      const s = heap.pop();
      if (closed[s]) continue;
      closed[s] = 1;
      const i = Math.floor(s / HEADINGS);
      const heading = s - i * HEADINGS;
      if (goal[i]) {
        found = s;
        break;
      }
      if (++expansions > MAX_EXPANSIONS) break;
      const c = (i % cols) + bounds.minC;
      const r = Math.floor(i / cols) + bounds.minR;
      for (let d = 0; d < 4; d++) {
        const nc = c + MOVES[d][0];
        const nr = r + MOVES[d][1];
        if (!inside(nc, nr)) continue;
        const ni = indexOf(nc, nr);
        const ns = ni * HEADINGS + d;
        if (solid[ni] || closed[ns]) continue;
        const g = dist[s] + stepCost(ni, d, heading);
        if (g >= dist[ns]) continue;
        dist[ns] = g;
        parent[ns] = s;
        heap.push(g + heuristic(nc, nr), ns);
      }
    }
    if (found < 0) return { id: request.id, cells: [], turns: 0 };

    const cells: Array<[number, number]> = [];
    const headings: number[] = [];
    for (let s = found; s !== -1; s = parent[s]) {
      const i = Math.floor(s / HEADINGS);
      cells.push([(i % cols) + bounds.minC, Math.floor(i / cols) + bounds.minR]);
      headings.push(s - i * HEADINGS);
    }
    cells.reverse();
    headings.reverse();

    let turns = 0;
    for (let k = 1; k < cells.length; k++) {
      if (k >= 2 && headings[k] !== headings[k - 1]) turns++;
      usage[indexOf(cells[k][0], cells[k][1])] |= DIR_BIT[headings[k]];
    }
    if (cells.length > 1) usage[indexOf(cells[0][0], cells[0][1])] |= DIR_BIT[headings[1]];
    return { id: request.id, cells, turns };
  };

  return requests.map(routeOne);
}
/**
 * Counts cells where two belts truly cross: one belt runs straight through a cell at right angles to a
 * belt from another path that also runs straight through it. A belt that turns, branches or joins a
 * trunk there is a junction, not a crossing, and is not counted.
 */
export function countPathCrossings(paths: ReadonlyArray<ReadonlyArray<readonly [number, number]>>): number {
  const cells = new Map<string, { horizontal: number[]; vertical: number[] }>();
  paths.forEach((path, pathIndex) => {
    for (let k = 1; k + 1 < path.length; k++) {
      const [pc, pr] = path[k - 1];
      const [c, r] = path[k];
      const [nc, nr] = path[k + 1];
      const straightH = pr === r && nr === r;
      const straightV = pc === c && nc === c;
      if (!straightH && !straightV) continue;
      const key = `${c},${r}`;
      let entry = cells.get(key);
      if (!entry) {
        entry = { horizontal: [], vertical: [] };
        cells.set(key, entry);
      }
      const list = straightH ? entry.horizontal : entry.vertical;
      if (!list.includes(pathIndex)) list.push(pathIndex);
    }
  });
  let crossings = 0;
  for (const entry of cells.values()) {
    if (entry.horizontal.some((p) => entry.vertical.some((q) => q !== p))) crossings++;
  }
  return crossings;
}

export interface SignatureScene {
  nodes: ReadonlyArray<{ id: string; kind: string; col: number; row: number; span: number; height: number }>;
  edges: ReadonlyArray<{
    from: string;
    to: string;
    width: number;
    speed: number;
    path: ReadonlyArray<readonly [number, number]>;
  }>;
}

function fixed(value: number): string {
  return String(Math.round(value * 1000));
}

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Hash of the placed geometry and routed belts. Equal signatures mean the same map is drawn. */
export function computeSceneSignature(scene: SignatureScene): string {
  const rows: string[] = [];
  for (const node of scene.nodes) {
    rows.push(
      ['n', node.id, node.kind, fixed(node.col), fixed(node.row), fixed(node.span), fixed(node.height)].join('|'),
    );
  }
  for (const edge of scene.edges) {
    const route = edge.path.map(([c, r]) => `${c},${r}`).join(';');
    rows.push(['e', edge.from, edge.to, fixed(edge.width), fixed(edge.speed), route].join('|'));
  }
  const text = rows.join('\n');
  return fnv1a(text, 0x811c9dc5) + fnv1a(text, 0x9747b28c);
}
