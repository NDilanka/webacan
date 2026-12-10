import type { SectorSummary } from './types';

export interface MapUrl {
  url: string;
  title: string | null;
}

const NON_PAGE = /\.(pdf|png|jpe?g|gif|svg|webp|zip|xml|json|txt|mp4|webm)$/i;

export function sectorOf(pathname: string): string {
  const first = pathname.split('/').filter(Boolean)[0];
  return first ? `/${first.toLowerCase()}` : '/';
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

/** Picks up to `count` same-site, non-home pages, one per sector first. */
export function pickSamplePages(
  domain: string,
  urls: MapUrl[],
  sectors: SectorSummary[],
  count: number
): string[] {
  const usable = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.pathname === '/' || NON_PAGE.test(parsed.pathname)) return false;
      const host = parsed.hostname;
      return host === domain || host === `www.${domain}` || host.endsWith(`.${domain}`);
    } catch {
      return false;
    }
  };
  const picked: string[] = [];
  const push = (candidate: string) => {
    if (picked.length < count && !picked.includes(candidate) && usable(candidate)) picked.push(candidate);
  };
  for (const sector of sectors) push(sector.sample.url);
  for (const item of urls) push(item.url);
  return picked;
}
