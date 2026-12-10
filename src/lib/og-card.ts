import { normalizeDomain, validatePublicDomain } from './domain';
import { shareLabel } from './share-label';
import type { Store } from './store';
import type { AxGrade, FactoryModel, PresetFile } from './types';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const SITE_URL = 'https://webacan.vercel.app';
export const SITE_HOST = new URL(SITE_URL).host;
export const DISCLOSURE = 'API credits provided by Context.dev';
export const DEFAULT_ACCENT = '#2563EB';

const MAX_SECTORS = 4;
const SECTOR_MIN_PX = 24;
const SECTOR_RANGE_PX = 20;

export interface OgSector {
  name: string;
  count: number;
  size: number;
}

export interface OgFacts {
  domain: string;
  accent: string;
  grade: AxGrade;
  score: number;
  home: { htmlChars: number; markdownChars: number; share: string } | null;
  median: string;
  pagesOk: number;
  sectors: OgSector[];
}

function validAccent(value: string | null): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_ACCENT;
}

/** Sector names are sized by how many mapped URLs they hold. The largest sector gets the largest size. */
function sizedSectors(model: FactoryModel): OgSector[] {
  const top = model.map.sectors.slice(0, MAX_SECTORS);
  const max = Math.max(1, ...top.map((sector) => sector.count));
  return top.map((sector) => ({
    name: sector.name,
    count: sector.count,
    size: SECTOR_MIN_PX + Math.round((SECTOR_RANGE_PX * sector.count) / max),
  }));
}

/** Only the numbers the image shows, taken from the stored model. */
export function ogFacts(model: FactoryModel): OgFacts {
  const home = model.pages.find((page) => page.kind === 'home' && page.ok && page.htmlChars > 0) ?? null;
  return {
    domain: model.domain,
    accent: validAccent(model.brand.accent),
    grade: model.ax.grade,
    score: model.ax.score,
    home: home
      ? {
          htmlChars: home.htmlChars,
          markdownChars: home.markdownChars,
          share: shareLabel(home.compressionRatio),
        }
      : null,
    median: shareLabel(model.totals.medianCompressionRatio),
    pagesOk: model.totals.pagesOk,
    sectors: sizedSectors(model),
  };
}

/**
 * The model behind a domain's unfurl image: a shipped preset, then the shared cache.
 * Never builds live, so the image route spends no Context.dev credits.
 */
export async function findOgModel(rawDomain: string, presets: PresetFile, store: Store): Promise<FactoryModel | null> {
  const domain = normalizeDomain(rawDomain);
  if (validatePublicDomain(domain)) return null;
  if (Object.prototype.hasOwnProperty.call(presets.models, domain)) return presets.models[domain] ?? null;
  try {
    return await store.getCachedModel(domain);
  } catch {
    return null;
  }
}
