import type { SectorSummary } from './types';

export interface MapUrl {
  url: string;
  title: string | null;
}

const NON_PAGE = /\.(pdf|png|jpe?g|gif|svg|webp|zip|xml|json|txt|mp4|webm)$/i;

/** Sectors that hold terms and policy pages. They are skipped for sampling when other sectors exist. */
export const LEGAL_SECTOR = /^\/(legal|terms|privacy|policies|dpa|ssa|tos)\b/i;

export function sectorOf(pathname: string): string {
  const first = pathname.split('/').filter(Boolean)[0];
  return first ? `/${first.toLowerCase()}` : '/';
}

export function isLegalSector(name: string): boolean {
  return LEGAL_SECTOR.test(name);
}

/** Groups mapped URLs by their first path segment. Largest sectors first. */
export function groupSectors(urls: MapUrl[], limit = 6): SectorSummary[] {
  const groups = new Map<string, SectorSummary>();
  for (const item of urls) {
    let pathname: string;
    try {
      pathname = new URL(item.url).pathname;
    } catch {
      continue;
    }
    const name = sectorOf(pathname);
    const existing = groups.get(name);
    if (existing) existing.count += 1;
    else groups.set(name, { name, count: 1, sample: { url: item.url, title: item.title } });
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** The sector of a same-site, non-home page that may be sampled, or null. */
function sampleSector(url: string, domain: string, skipLegal: boolean): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname;
  const sameSite = host === domain || host === `www.${domain}` || host.endsWith(`.${domain}`);
  if (!sameSite || parsed.pathname === '/' || NON_PAGE.test(parsed.pathname)) return null;
  const sector = sectorOf(parsed.pathname);
  if (skipLegal && isLegalSector(sector)) return null;
  return sector;
}

/**
 * Picks up to `count` pages, one per sector per round, largest sectors first.
 * When at least two non-legal sectors exist, legal sectors are skipped so terms pages cannot dominate.
 */
export function pickSamplePages(
  domain: string,
  urls: MapUrl[],
  sectors: SectorSummary[],
  count: number
): string[] {
  const skipLegal = sectors.filter((sector) => !isLegalSector(sector.name)).length >= 2;
  const queues = new Map<string, string[]>();
  for (const item of urls) {
    const sector = sampleSector(item.url, domain, skipLegal);
    if (sector === null) continue;
    const queue = queues.get(sector) ?? [];
    if (!queue.includes(item.url)) queue.push(item.url);
    queues.set(sector, queue);
  }
  const ordered = [...sectors.map((sector) => sector.name), ...queues.keys()].filter(
    (name, index, all) => all.indexOf(name) === index && queues.has(name)
  );
  const picked: string[] = [];
  let progressed = true;
  while (picked.length < count && progressed) {
    progressed = false;
    for (const name of ordered) {
      const next = queues.get(name)?.shift();
      if (next === undefined) continue;
      picked.push(next);
      progressed = true;
      if (picked.length >= count) break;
    }
  }
  return picked;
}
