// Scene geometry for the factory map. Pure data with no DOM access, so it runs in Node tests and in the browser.
import { computeSceneSignature, countPathCrossings, routeBelts, type RouteRect, type RouteRequest } from './router';
import type {
  BrandSummary,
  CallMeta,
  FactoryModel,
  GateSummary,
  MapSummary,
  PageProbe,
  PageSummary,
  PageTag,
  SiteProbes,
  StreamEvent,
} from './types';

/** Lattice cells per grid unit. Belts route on this finer grid so they can turn between machines. */
export const LATTICE = 2;
/** Plan pixels per grid unit. Matches the isometric tile size used by render.ts. */
export const TILE = 36;
export const PAGE_SLOTS = 3;
const MAX_MINES = 6;
const PAGE_SPACING = 4;
const MINE_GAP = 0.45;
const LABEL_HEIGHT = 16;
const LABEL_NUDGE = 18;
const LABEL_TRIES = 6;
const LABEL_COST = 1000;
const U = { gate: -9, mine: -4, smelter: 1, refinery: 6, json: 10.5 } as const;

export const STAGES: ReadonlyArray<{ u: number; label: string }> = [
  { u: U.gate, label: '01 · GATE & BRAND' },
  { u: U.mine, label: '02 · SECTOR MINES' },
  { u: U.smelter, label: '03 · SMELTERS' },
  { u: U.refinery, label: '04 · REFINERIES' },
  { u: U.json, label: '05 · ASSEMBLERS' },
];

export type NodeKind = 'gate' | 'beacon' | 'mine' | 'smelter' | 'refinery' | 'assembler';
export type PlainSignal = 'pass' | 'stop' | 'idle';

export interface LabelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SceneNode {
  id: string;
  kind: NodeKind;
  label: string;
  detail: string;
  /** Grid position of the footprint centre. */
  col: number;
  row: number;
  /** Footprint side in grid units. */
  span: number;
  /** Silhouette height in grid units, before the camera scales it. */
  height: number;
  /** Index into STAGES. */
  stage: number;
  ok: boolean;
  /** True while the step is still arriving from the stream. */
  pending: boolean;
  url: string | null;
  call: CallMeta | null;
  /** Refinery: the site already serves Markdown, so the MD lamp lights. */
  lamp: boolean;
  /** Smelter: result of the plain server GET that runs beside the Context.dev lane. */
  signal: PlainSignal;
  /** Refinery: relative size of the Markdown crate it sends on. */
  crate: number;
  tags: PageTag[];
  labelBox: LabelBox;
}

export interface SceneEdge {
  id: string;
  from: string;
  to: string;
  /** Sankey width, 1 to 5. */
  width: number;
  /** Bot speed from call latency, 0.35 to 2. */
  speed: number;
  /** Routed belt in lattice cells (LATTICE per grid unit). Empty when no route was found. */
  path: Array<[number, number]>;
  turns: number;
}

export interface Scene {
  nodes: SceneNode[];
  edges: SceneEdge[];
  signature: string;
}

export interface SourcePage {
  url: string;
  probe: PageProbe | null;
  page: PageSummary | null;
}

/** Everything the map can draw so far. Each field is filled as its stream event arrives. */
export interface SceneSource {
  gate?: GateSummary | null;
  brand?: BrandSummary | null;
  map?: MapSummary | null;
  siteProbes?: SiteProbes | null;
  pages?: SourcePage[];
  /** True once the build has finished, so missing page slots are not still waiting. */
  complete?: boolean;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Maps a size onto a range on a log scale, so one very large page does not flatten the rest. */
export function logScale(value: number, low: number, high: number, min: number, max: number): number {
  const span = Math.log10(high + 1) - Math.log10(low + 1);
  if (span <= 0) return value >= high ? max : min;
  return min + clamp((Math.log10(value + 1) - Math.log10(low + 1)) / span, 0, 1) * (max - min);
}

/** Bot speed for a Context.dev call. Quicker answers move the bots faster. */
export function speedFor(latencyMs: number): number {
  return clamp(1200 / Math.max(latencyMs, 200), 0.35, 2);
}

/** Markdown characters as a share of HTML characters. Null when the page has no HTML. */
export function contentShare(page: PageSummary): number | null {
  if (page.compressionRatio !== null && page.compressionRatio !== undefined) return page.compressionRatio;
  return page.htmlChars > 0 ? page.markdownChars / page.htmlChars : null;
}

export function servedAsMarkdown(page: PageSummary): boolean {
  return page.htmlChars > 0 && page.markdownChars / page.htmlChars > 0.95;
}

/** Median of the content shares of the pages that came back. `n` is how many pages the median covers. */
export function medianContentShare(pages: PageSummary[]): { value: number | null; n: number } {
  const shares = pages
    .filter((page) => page.ok)
    .map((page) => contentShare(page))
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const n = shares.length;
  if (n === 0) return { value: null, n };
  const mid = Math.floor(n / 2);
  return { value: n % 2 ? shares[mid] : (shares[mid - 1] + shares[mid]) / 2, n };
}

/** Tags shown in the UI. Text-heavy means more than a quarter of the HTML survives as content. */
export function uiTags(page: PageSummary, probe: PageProbe | null): PageTag[] {
  const tags: PageTag[] = [];
  if (page.tags.includes('timeout')) tags.push('timeout');
  if (probe?.rawBlocked) tags.push('raw-blocked');
  if (servedAsMarkdown(page)) tags.push('served-as-markdown');
  const share = contentShare(page);
  if (share !== null && share > 0.25) tags.push('text-heavy');
  return tags;
}

/** Stop when a plain GET is blocked or fails, pass when it returns a page. */
export function plainSignal(probe: PageProbe | null): PlainSignal {
  if (!probe) return 'idle';
  if (probe.rawBlocked || probe.rawStatus === null || probe.rawStatus >= 400) return 'stop';
  return 'pass';
}

function where(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return url.slice(0, 15);
  }
  if (path === '/' || path === '') return 'home';
  return path.length > 15 ? `${path.slice(0, 15)}…` : path;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function flowWidth(value: number, max: number): number {
  return clamp(1 + 4 * Math.sqrt(Math.max(0, value) / Math.max(1, max)), 1, 5);
}
const GATE_SPAN = 2.2;
const BEACON_SPAN = 1.2;
const BEACON_ROW = -6;
const PAGE_SPAN = 2;
const MINE_MIN_SPAN = 1.2;
const MINE_MAX_SPAN = 3.2;

interface Mine {
  name: string;
  count: number;
  node: SceneNode;
}

interface Slot {
  page: PageSummary | null;
  smelter: SceneNode;
  refinery: SceneNode;
  assembler: SceneNode;
}

interface Layout {
  gate: SceneNode;
  nodes: SceneNode[];
  mines: Mine[];
  slots: Slot[];
}

function makeNode(fields: Omit<SceneNode, 'labelBox'>): SceneNode {
  return { ...fields, labelBox: { x0: 0, y0: 0, x1: 0, y1: 0 } };
}

function pageRow(slot: number): number {
  return (slot - (PAGE_SLOTS - 1) / 2) * PAGE_SPACING;
}

function placeMines(map: MapSummary | null | undefined): Mine[] {
  if (!map || !map.ok) return [];
  const sectors = [...map.sectors].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, MAX_MINES);
  const maxCount = Math.max(1, ...sectors.map((s) => s.count));
  const spans = sectors.map((s) => clamp(MINE_MAX_SPAN * Math.sqrt(s.count / maxCount), MINE_MIN_SPAN, MINE_MAX_SPAN));
  const total = spans.reduce((sum, span) => sum + span, 0) + MINE_GAP * Math.max(0, sectors.length - 1);
  let top = -total / 2;
  return sectors.map((sector, i) => {
    const span = spans[i];
    const row = top + span / 2;
    top += span + MINE_GAP;
    const node = makeNode({
      id: `mine:${sector.name}`,
      kind: 'mine',
      label: clip(sector.name, 18),
      detail: `${sector.count} URLs`,
      col: STAGES[1].u,
      row,
      span,
      height: logScale(sector.count, 1, maxCount, 0.9, 1.8),
      stage: 1,
      ok: true,
      pending: false,
      url: sector.sample.url,
      call: map.call,
      lamp: false,
      signal: 'idle',
      crate: 0,
      tags: [],
    });
    return { name: sector.name, count: sector.count, node };
  });
}

function placeSlot(k: number, row: number, entry: SourcePage | null): Slot {
  const page = entry?.page ?? null;
  const probe = entry?.probe ?? page?.probe ?? null;
  const url = entry?.url ?? page?.url ?? null;
  const tags = page ? uiTags(page, probe) : [];
  const name = url ? where(url) : 'waiting';
  const smelter = makeNode({
    id: `smelter:${k}`,
    kind: 'smelter',
    label: name,
    detail: page
      ? page.ok
        ? `${page.htmlChars} HTML chars`
        : clip(page.error ?? 'Page failed', 60)
      : probe
        ? 'Plain GET answered, scraping'
        : 'Waiting for page',
    col: STAGES[2].u,
    row,
    span: PAGE_SPAN,
    height: page ? logScale(page.htmlChars, 1000, 2000000, 0.9, 3) : 0.9,
    stage: 2,
    ok: page?.ok ?? false,
    pending: !page,
    url,
    call: page?.call ?? null,
    lamp: false,
    signal: plainSignal(probe),
    crate: 0,
    tags: tags.filter((t) => t === 'timeout' || t === 'raw-blocked'),
  });
  const refinery = makeNode({
    id: `refinery:${k}`,
    kind: 'refinery',
    label: url ? `MD ${name}` : 'waiting',
    detail: page ? `${page.markdownChars} MD chars, ${page.markdownTokensEst} tokens` : 'Waiting for page',
    col: STAGES[3].u,
    row,
    span: PAGE_SPAN,
    height: page ? logScale(page.markdownChars, 100, 30000, 0.8, 2.6) : 0.8,
    stage: 3,
    ok: page?.ok ?? false,
    pending: !page,
    url,
    call: page?.call ?? null,
    lamp: page ? servedAsMarkdown(page) : false,
    signal: 'idle',
    crate: page ? logScale(page.markdownChars, 100, 30000, 0.2, 1) : 0.2,
    tags: tags.filter((t) => t === 'served-as-markdown' || t === 'text-heavy'),
  });
  const assembler = makeNode({
    id: `assembler:${k}`,
    kind: 'assembler',
    label: url ? `JSON ${name}` : 'waiting',
    detail: page ? `${page.jsonLdBlocks} JSON-LD, ${page.headingCount} headings` : 'Waiting for page',
    col: STAGES[4].u,
    row,
    span: PAGE_SPAN,
    height: page ? logScale(page.jsonLdBlocks + page.headingCount, 0, 60, 0.8, 2.2) : 0.8,
    stage: 4,
    ok: page?.ok ?? false,
    pending: !page,
    url,
    call: null,
    lamp: false,
    signal: 'idle',
    crate: 0,
    tags: [],
  });
  return { page, smelter, refinery, assembler };
}

/** Slot indices that get a row: every slot while the build runs, only the finished pages once it is complete. */
function liveSlots(source: SceneSource): number[] {
  const complete = source.complete === true;
  return Array.from({ length: PAGE_SLOTS }, (_, k) => k).filter((k) => !complete || source.pages?.[k]);
}

function permutations(items: number[]): number[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations(items.filter((_, j) => j !== i)).map((tail) => [item, ...tail]));
}

/**
 * Row orders to try, best guess first. Rows follow the feeder mine's row, so belts from the mine stack
 * reach the smelters without crossing. Other orders are tried only when that one still leaves a crossing.
 */
function rowOrders(source: SceneSource): number[][] {
  const mines = placeMines(source.map);
  const feederRow = (k: number): number => {
    const mine = mineFor(mines, source.pages?.[k]?.url ?? null);
    return mine ? mine.node.row : 0;
  };
  const feeder = liveSlots(source).sort((a, b) => feederRow(a) - feederRow(b) || a - b);
  return permutations(feeder);
}

function placeNodes(source: SceneSource, order: number[]): Layout {
  const gate = makeNode({
    id: 'gate',
    kind: 'gate',
    label: 'Context.dev gate',
    detail: source.gate
      ? source.gate.ok
        ? `${source.gate.addresses.length} addresses, ${source.gate.latencyMs} ms`
        : clip(source.gate.error ?? 'Gate failed', 60)
      : 'Waiting for the gate',
    col: STAGES[0].u,
    row: 0,
    span: GATE_SPAN,
    height: 2.3,
    stage: 0,
    ok: source.gate?.ok ?? false,
    pending: !source.gate,
    url: null,
    call: null,
    lamp: false,
    signal: 'idle',
    crate: 0,
    tags: [],
  });
  const nodes: SceneNode[] = [gate];
  if (source.siteProbes) {
    const llms = source.siteProbes.llmsTxt;
    nodes.push(
      makeNode({
        id: 'beacon',
        kind: 'beacon',
        label: '/llms.txt',
        detail: llms.ok ? `${llms.linkCount} links, ${llms.chars} chars` : `HTTP ${llms.status ?? 'no reply'}`,
        col: STAGES[0].u,
        row: BEACON_ROW,
        span: BEACON_SPAN,
        height: llms.ok ? 1.6 : 0.8,
        stage: 0,
        ok: llms.ok,
        pending: false,
        url: llms.url,
        call: null,
        lamp: llms.ok,
        signal: 'idle',
        crate: 0,
        tags: [],
      }),
    );
  }
  const mines = placeMines(source.map);
  nodes.push(...mines.map((mine) => mine.node));
  const slots: Slot[] = order.map((k) => placeSlot(k, pageRow(order.indexOf(k)), source.pages?.[k] ?? null));
  for (const slot of slots) nodes.push(slot.smelter, slot.refinery, slot.assembler);
  return { gate, nodes, mines, slots };
}

function boxAt(x: number, y: number, width: number): LabelBox {
  return { x0: x, y0: y, x1: x + width, y1: y + LABEL_HEIGHT };
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Reserves one label box per node in plan pixels, above or below the footprint, without overlapping another label. */
function placeLabels(nodes: SceneNode[]): void {
  const placed: LabelBox[] = [];
  for (const node of nodes) {
    const width = Math.round(node.label.length * 6.6 + 14);
    const cx = node.col * TILE;
    const top = (node.row - node.span / 2) * TILE;
    const bottom = (node.row + node.span / 2) * TILE;
    const options: LabelBox[] = [];
    for (let t = 0; t < LABEL_TRIES; t++) {
      const shift = t * LABEL_NUDGE;
      options.push(boxAt(cx - width / 2, top - LABEL_HEIGHT - 4 - shift, width));
      options.push(boxAt(cx - width / 2, bottom + 4 + shift, width));
    }
    const chosen = options.find((box) => placed.every((other) => !overlaps(box, other))) ?? options[0];
    node.labelBox = chosen;
    placed.push(chosen);
  }
}
/** Lattice rectangle a machine occupies. Belts start and end on the cells around it. */
export function footprintOf(node: SceneNode): RouteRect {
  const side = Math.max(1, Math.round(node.span * LATTICE));
  return {
    c: Math.round((node.col - node.span / 2) * LATTICE),
    r: Math.round((node.row - node.span / 2) * LATTICE),
    w: side,
    h: side,
  };
}

/** The mine whose sector holds the page's path, so the page's belt starts at that mine. */
function mineFor(mines: Mine[], url: string | null): Mine | null {
  if (!url) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  let best: Mine | null = null;
  for (const mine of mines) {
    const hit = path === mine.name || path.startsWith(`${mine.name}/`);
    if (hit && (!best || mine.name.length > best.name.length)) best = mine;
  }
  return best;
}

/** Makes belts pay to enter a label box. Lattice cells are compared with plan-pixel label boxes. */
function labelPenalty(nodes: SceneNode[]): (col: number, row: number) => number {
  const boxes = nodes.map((node) => node.labelBox);
  const cell = TILE / LATTICE;
  return (col, row) => {
    const x0 = col * cell;
    const y0 = row * cell;
    for (const box of boxes) {
      if (x0 < box.x1 && box.x0 < x0 + cell && y0 < box.y1 && box.y0 < y0 + cell) return LABEL_COST;
    }
    return 0;
  };
}

interface Link {
  from: SceneNode;
  to: SceneNode;
  width: number;
  speed: number;
}

/** The belts the factory needs, in the order they are routed. Earlier belts set the trunks later ones share. */
function linkPlan(source: SceneSource, layout: Layout): Link[] {
  const links: Link[] = [];
  const maxCount = Math.max(1, ...layout.mines.map((mine) => mine.count));
  const mineSpeed = source.map?.call ? speedFor(source.map.call.latencyMs) : 0.5;
  for (const mine of layout.mines) {
    links.push({ from: layout.gate, to: mine.node, width: flowWidth(mine.count, maxCount), speed: mineSpeed });
  }
  const pages = layout.slots.map((slot) => slot.page);
  const maxHtml = Math.max(1, ...pages.map((page) => page?.htmlChars ?? 0));
  const maxMd = Math.max(1, ...pages.map((page) => page?.markdownChars ?? 0));
  for (const slot of layout.slots) {
    const page = slot.page;
    const speed = page?.call ? speedFor(page.call.latencyMs) : 0.5;
    const feeder = mineFor(layout.mines, slot.smelter.url);
    links.push({
      from: feeder ? feeder.node : layout.gate,
      to: slot.smelter,
      width: page ? flowWidth(page.htmlChars, maxHtml) : 1,
      speed,
    });
    const md = page ? flowWidth(page.markdownChars, maxMd) : 1;
    links.push({ from: slot.smelter, to: slot.refinery, width: md, speed });
    links.push({ from: slot.refinery, to: slot.assembler, width: md, speed });
  }
  return links;
}

function routeEdges(source: SceneSource, layout: Layout, nodes: SceneNode[]): SceneEdge[] {
  const links = linkPlan(source, layout);
  const requests: RouteRequest[] = links.map((link) => ({
    id: `${link.from.id}>${link.to.id}`,
    from: footprintOf(link.from),
    to: footprintOf(link.to),
  }));
  const routed = routeBelts(nodes.map(footprintOf), requests, { penalty: labelPenalty(nodes) });
  return links.map((link, i) => ({
    id: requests[i].id,
    from: link.from.id,
    to: link.to.id,
    width: link.width,
    speed: link.speed,
    path: routed[i].cells,
    turns: routed[i].turns,
  }));
}
/** Lays out and routes everything the source holds so far. Missing steps show as pending nodes. */
export function buildScene(source: SceneSource): Scene {
  const orders = rowOrders(source);
  let scene = layoutWith(source, orders[0]);
  let crossings = countPathCrossings(scene.edges.map((edge) => edge.path));
  for (const order of orders.slice(1)) {
    if (crossings === 0) break;
    const candidate = layoutWith(source, order);
    const count = countPathCrossings(candidate.edges.map((edge) => edge.path));
    if (count < crossings) {
      scene = candidate;
      crossings = count;
    }
  }
  scene.signature = computeSceneSignature(scene);
  return scene;
}

function layoutWith(source: SceneSource, order: number[]): Scene {
  const layout = placeNodes(source, order);
  placeLabels(layout.nodes);
  return { nodes: layout.nodes, edges: routeEdges(source, layout, layout.nodes), signature: '' };
}

/** The full source for a finished model. Matches what the stream reducer builds from the same events. */
export function sourceFromModel(model: FactoryModel): SceneSource {
  return {
    gate: model.gate,
    brand: model.brand,
    map: model.map,
    siteProbes: model.siteProbes,
    pages: model.pages.map((page) => ({ url: page.url, probe: page.probe ?? null, page })),
    complete: true,
  };
}

function putPage(
  pages: SourcePage[] | undefined,
  url: string,
  patch: Partial<Pick<SourcePage, 'probe' | 'page'>>,
): SourcePage[] {
  const next = (pages ?? []).slice();
  let k = next.findIndex((entry) => entry.url === url);
  if (k < 0) {
    if (next.length >= PAGE_SLOTS) return next;
    next.push({ url, probe: null, page: null });
    k = next.length - 1;
  }
  next[k] = { ...next[k], ...patch };
  return next;
}

/** Folds one stream event into the source. Events arrive in build order, so each one only adds to what is known. */
export function applyEvent(source: SceneSource, event: StreamEvent): SceneSource {
  switch (event.type) {
    case 'gate':
      return { ...source, gate: event.gate };
    case 'site_probes':
      return { ...source, siteProbes: event.siteProbes };
    case 'map':
      return { ...source, map: event.map };
    case 'brand':
      return { ...source, brand: event.brand };
    case 'page_probe':
      return { ...source, pages: putPage(source.pages, event.url, { probe: event.probe }) };
    case 'page_scrape':
      return { ...source, pages: putPage(source.pages, event.page.url, { page: event.page }) };
    case 'complete':
      return sourceFromModel(event.model);
    case 'error':
      return source;
  }
}

