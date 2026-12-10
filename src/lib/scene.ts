import type { CallMeta, FactoryModel } from './types';

export type NodeKind = 'gate' | 'mine' | 'smelter' | 'refinery' | 'assembler';

export interface SceneNode {
  id: string;
  kind: NodeKind;
  label: string;
  detail: string;
  col: number;
  row: number;
  ok: boolean;
  url: string | null;
  call: CallMeta | null;
}

export interface SceneEdge {
  from: string;
  to: string;
}

export interface Scene {
  nodes: SceneNode[];
  edges: SceneEdge[];
}

const MAX_MINES = 6;

function spread(index: number, count: number): number {
  return index - (count - 1) / 2;
}

// Convert landscape stage coordinates (u = left->right, v = top->bottom) into true isometric grid (col, row).
function gridPos(u: number, v: number): { col: number; row: number } {
  return { col: u + v, row: v - u };
}

function pathOf(url: string): string {
  try {
    const path = new URL(url).pathname;
    return path === '/' ? 'home' : path.length > 16 ? `${path.slice(0, 15)}…` : path;
  } catch {
    return 'page';
  }
}

/** Turns one factory model into the topology drawn on the canvas. Every node maps to a real response or count. */
export function buildScene(model: FactoryModel): Scene {
  const nodes: SceneNode[] = [];
  const edges: SceneEdge[] = [];

  const addresses = model.gate.addresses.length;
  const gatePos = gridPos(-4.4, 0.8);
  nodes.push({
    id: 'gate',
    kind: 'gate',
    label: 'DNS gate',
    detail: model.gate.ok
      ? `${addresses} public address${addresses === 1 ? '' : 'es'} checked`
      : model.gate.error ?? 'gate failed',
    ...gatePos,
    ok: model.gate.ok,
    url: null,
    call: null,
  });

  const brandPos = gridPos(-4.4, -2.6);
  nodes.push({
    id: 'brand',
    kind: 'assembler',
    label: 'Brand',
    detail: model.brand.ok
      ? `${model.brand.colors.length} brand colors · ${model.brand.industries.length} industries`
      : model.brand.error ?? 'no brand record',
    ...brandPos,
    ok: model.brand.ok,
    url: null,
    call: model.brand.call,
  });
  edges.push({ from: 'gate', to: 'brand' });

  const sectors = model.map.sectors.slice(0, MAX_MINES);
  const mineCount = Math.max(sectors.length, 1);
  if (sectors.length === 0) {
    nodes.push({
      id: 'mine-0',
      kind: 'mine',
      label: model.map.ok ? 'No sectors' : 'Map error',
      detail: model.map.error ?? 'Context.dev returned no URLs',
      ...gridPos(-1.9, 0),
      ok: false,
      url: null,
      call: model.map.call,
    });
    edges.push({ from: 'gate', to: 'mine-0' });
  }
  sectors.forEach((sector, i) => {
    const id = `mine-${i}`;
    const vStep = mineCount >= 5 ? 1.55 : 2.1;
    const uOffset = mineCount >= 4 ? (i % 2 === 0 ? -2.25 : -1.45) : -1.9;
    const p = gridPos(uOffset, spread(i, mineCount) * vStep);
    nodes.push({
      id,
      kind: 'mine',
      label: sector.name.length > 14 ? `${sector.name.slice(0, 13)}…` : sector.name,
      detail: `${sector.count} URL${sector.count === 1 ? '' : 's'} in this sector`,
      ...p,
      ok: true,
      url: sector.sample?.url ?? null,
      call: model.map.call,
    });
    edges.push({ from: 'gate', to: id });
  });

  const pages = model.pages;
  const pageCount = Math.max(pages.length, 1);
  pages.forEach((page, i) => {
    const v = spread(i, pageCount) * 2.6;
    const smelter = `smelter-${i}`;
    const refinery = `refinery-${i}`;
    const json = `json-${i}`;
    const where = page.kind === 'home' ? 'home' : pathOf(page.url);
    nodes.push({
      id: smelter,
      kind: 'smelter',
      label: `Smelt · ${where}`,
      detail: `HTTP ${page.call.httpStatus ?? 'n/a'} · ${page.call.latencyMs ?? 'n/a'} ms · ${page.call.creditsConsumed ?? 0} credit`,
      ...gridPos(0.55, v),
      ok: page.ok,
      url: page.url,
      call: page.call,
    });
    nodes.push({
      id: refinery,
      kind: 'refinery',
      label: `Refine · ${where}`,
      detail: `${page.markdownChars.toLocaleString('en-US')} markdown chars · ~${page.markdownTokensEst.toLocaleString('en-US')} tokens`,
      ...gridPos(2.55, v),
      ok: page.ok,
      url: page.url,
      call: page.call,
    });
    nodes.push({
      id: json,
      kind: 'assembler',
      label: `JSON · ${where}`,
      detail: `${page.jsonLdBlocks} JSON-LD block${page.jsonLdBlocks === 1 ? '' : 's'} · ${page.headingCount} headings`,
      ...gridPos(4.55, v),
      ok: page.ok,
      url: page.url,
      call: page.call,
    });
    edges.push({ from: smelter, to: refinery });
    edges.push({ from: refinery, to: json });
    if (sectors.length > 0) {
      edges.push({ from: `mine-${i % sectors.length}`, to: smelter });
    }
  });

  return { nodes, edges };
}
