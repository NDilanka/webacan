import { callBrand, callMap, callScrape, type ApiResult } from './contextdev';
import { normalizeHex, pickAccent } from './color';
import { groupSectors, pickSamplePages, type MapUrl } from './sectors';
import { resolvePublicHost } from './ssrf';
import type {
  BrandSummary,
  CallMeta,
  FactoryModel,
  FactoryTotals,
  GateSummary,
  MapSummary,
  PageSummary,
} from './types';

export const MAP_LINKS = 100;
export const SAMPLE_PAGES = 2;

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function truncate(value: string | null, max: number): string | null {
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

function summarizeMap(result: ApiResult): { summary: MapSummary; urls: MapUrl[] } {
  if (!result.ok) {
    return {
      summary: { ok: false, error: result.error, urlCount: 0, sectors: [], sample: [], call: result.call },
      urls: [],
    };
  }
  const raw: any[] = Array.isArray(result.json?.urls) ? result.json.urls : [];
  const urls: MapUrl[] = raw.flatMap((item) =>
    typeof item?.url === 'string' ? [{ url: item.url, title: str(item.title) }] : []
  );
  return {
    summary: {
      ok: true,
      error: null,
      urlCount: urls.length,
      sectors: groupSectors(urls),
      sample: urls.slice(0, 12).map((u) => ({ url: u.url, title: u.title })),
      call: result.call,
    },
    urls,
  };
}

function summarizeBrand(result: ApiResult): BrandSummary {
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      title: null,
      slogan: null,
      description: null,
      accent: null,
      colors: [],
      logoUrl: null,
      industries: [],
      employeesRange: null,
      primaryLanguage: null,
      call: result.call,
    };
  }
  const brand: any = result.json?.brand ?? {};
  const hasRecord = Object.keys(brand).length > 0;
  const colors = (Array.isArray(brand.colors) ? brand.colors : []).flatMap((c: any) => {
    const hex = normalizeHex(c?.hex);
    return hex ? [{ hex, name: str(c?.name), source: str(c?.source) }] : [];
  });
  const logos: any[] = Array.isArray(brand.logos) ? brand.logos : [];
  const logo = logos.find((l) => l?.type === 'logo' && l?.mode === 'light') ?? logos[0];
  const industries: string[] = [];
  const eic: any[] = Array.isArray(brand.industries?.eic) ? brand.industries.eic : [];
  for (const entry of eic) {
    const name = str(entry?.industry);
    if (name && !industries.includes(name) && industries.length < 4) industries.push(name);
  }
  return {
    ok: hasRecord,
    error: hasRecord ? null : 'Context.dev returned no brand record for this domain.',
    title: str(brand.title),
    slogan: str(brand.slogan),
    description: truncate(str(brand.description), 320),
    accent: pickAccent(colors),
    colors: colors.slice(0, 8),
    logoUrl: typeof logo?.url === 'string' ? logo.url : null,
    industries,
    employeesRange: str(brand.employees?.range),
    primaryLanguage: str(brand.primary_language),
    call: result.call,
  };
}

function summarizePage(result: ApiResult, url: string, kind: 'home' | 'sample'): PageSummary {
  const json: any = result.ok ? result.json : null;
  const markdown: string = typeof json?.markdown?.data === 'string' ? json.markdown.data : '';
  const html: string = typeof json?.html?.data === 'string' ? json.html.data : '';
  const markdownChars = markdown.length;
  const htmlChars = html.length;
  const ok = result.ok && markdownChars > 0;
  let error: string | null = null;
  if (!ok) {
    error = result.ok ? 'Context.dev returned no markdown for this page.' : result.error;
  }
  return {
    url,
    kind,
    ok,
    error,
    title: str(json?.metadata?.title),
    htmlChars,
    markdownChars,
    markdownTokensEst: Math.round(markdownChars / 4),
    compressionRatio: ok && htmlChars > 0 ? round4(markdownChars / htmlChars) : null,
    jsonLdBlocks: Array.isArray(json?.metadata?.jsonLd) ? json.metadata.jsonLd.length : 0,
    headingCount: Array.isArray(json?.metadata?.headings) ? json.metadata.headings.length : 0,
    call: result.call,
  };
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Builds one factory from live Context.dev responses.
 * Credits per fresh domain: 1 map + 10 brand + 1 per scraped page (home + up to SAMPLE_PAGES).
 */
export async function buildFactory(domain: string, source: 'preset' | 'live'): Promise<FactoryModel> {
  const started = performance.now();
  const gateStarted = performance.now();
  const addresses = await resolvePublicHost(domain);
  const gate: GateSummary = {
    ok: true,
    addresses,
    error: null,
    latencyMs: Math.round(performance.now() - gateStarted),
  };

  const homeUrl = `https://${domain}/`;
  const [mapResult, brandResult, homeResult] = await Promise.all([
    callMap(domain, MAP_LINKS),
    callBrand(domain),
    callScrape(homeUrl),
  ]);
  const { summary: map, urls } = summarizeMap(mapResult);
  const brand = summarizeBrand(brandResult);

  const samples = pickSamplePages(domain, urls, map.sectors, SAMPLE_PAGES);
  const sampleResults = await Promise.all(samples.map((url) => callScrape(url)));
  const pages: PageSummary[] = [
    summarizePage(homeResult, homeUrl, 'home'),
    ...sampleResults.map((result, i) => summarizePage(result, samples[i] ?? homeUrl, 'sample')),
  ];

  const calls: CallMeta[] = [map.call, brand.call, ...pages.map((p) => p.call)];
  const okPages = pages.filter((p) => p.ok);
  const htmlChars = okPages.reduce((sum, p) => sum + p.htmlChars, 0);
  const markdownChars = okPages.reduce((sum, p) => sum + p.markdownChars, 0);
  const remaining = calls
    .map((c) => c.creditsRemaining)
    .filter((v): v is number => v !== null);
  const totals: FactoryTotals = {
    apiCalls: calls.length,
    creditsConsumed: calls.reduce((sum, c) => sum + (c.creditsConsumed ?? 0), 0),
    creditsRemaining: remaining.length ? Math.min(...remaining) : null,
    wallMs: Math.round(performance.now() - started),
    urlsDiscovered: map.urlCount,
    pagesOk: okPages.length,
    pagesTotal: pages.length,
    htmlChars,
    markdownChars,
    compressionRatio: htmlChars > 0 ? round4(markdownChars / htmlChars) : null,
  };

  return {
    schema: 'webacan.factory.v1',
    domain,
    source,
    builtAt: new Date().toISOString(),
    cacheStatus: source === 'preset' ? 'PRESET' : 'MISS',
    gate,
    brand,
    map,
    pages,
    totals,
  };
}
