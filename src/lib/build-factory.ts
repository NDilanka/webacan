import { callBrand, callMap, callScrape, type ApiResult } from './contextdev';
import { normalizeHex, pickAccent } from './color';
import { computeAxReport, medianOf, round4, tagPage } from './ax';
import { probePage as livePageProbe, probeSite as liveSiteProbe, type ProbeOptions } from './probe';
import { groupSectors, pickSamplePages, type MapUrl } from './sectors';
import { resolvePublicHost, type LookupFn } from './ssrf';
import type {
  BrandSummary,
  CacheStatus,
  CallMeta,
  FactoryModel,
  FactoryTotals,
  GateSummary,
  MapSummary,
  PageProbe,
  PageSummary,
  SiteProbes,
  StreamEvent,
} from './types';

export const MAP_LINKS = 100;
export const SAMPLE_PAGES = 2;

export interface ContextApi {
  callMap: (domain: string, maxLinks: number) => Promise<ApiResult>;
  callBrand: (domain: string) => Promise<ApiResult>;
  callScrape: (url: string) => Promise<ApiResult>;
}

export interface ProbeApi {
  probePage: (url: string, options?: ProbeOptions) => Promise<PageProbe>;
  probeSite: (domain: string, options?: ProbeOptions) => Promise<SiteProbes>;
}

/** Injection points for tests, and a DNS result the caller already holds. */
export interface BuildDeps {
  api?: Partial<ContextApi>;
  probes?: Partial<ProbeApi>;
  lookup?: LookupFn;
  gate?: GateSummary;
  onEvent?: (event: StreamEvent) => void;
}

interface Run {
  api: ContextApi;
  probes: ProbeApi;
  probeOptions: ProbeOptions;
  emit: (event: StreamEvent) => void;
}

const liveApi: ContextApi = { callMap, callBrand, callScrape };
const liveProbes: ProbeApi = { probePage: livePageProbe, probeSite: liveSiteProbe };

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function truncate(value: string | null, max: number): string | null {
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

/** Resolves the domain and refuses private answers. Throws HostError, which spends no credits. */
export async function resolveGate(domain: string, lookup?: LookupFn): Promise<GateSummary> {
  const started = performance.now();
  const addresses = await resolvePublicHost(domain, lookup);
  return { ok: true, addresses, error: null, latencyMs: Math.round(performance.now() - started) };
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
    tags: [],
  };
}

/** Totals across every Context.dev call and page, including calls retired by a re-sample. Balances stay internal; the public view nulls them. */
export function summarizeTotals(input: {
  map: MapSummary;
  brand: BrandSummary;
  pages: PageSummary[];
  wallMs: number;
  retired?: CallMeta[];
}): FactoryTotals {
  const { map, brand, pages, wallMs, retired = [] } = input;
  const calls: CallMeta[] = [map.call, brand.call, ...pages.map((p) => p.call), ...retired];
  const okPages = pages.filter((p) => p.ok);
  const htmlChars = okPages.reduce((sum, p) => sum + p.htmlChars, 0);
  const markdownChars = okPages.reduce((sum, p) => sum + p.markdownChars, 0);
  const balances = calls.flatMap((c) => (c.creditsRemaining === null ? [] : [c.creditsRemaining]));
  const failureReasons = [
    ...(map.ok ? [] : [`map: ${map.error}`]),
    ...(brand.ok ? [] : [`brand: ${brand.error}`]),
    ...pages.filter((p) => !p.ok).map((p) => `${p.kind} ${p.url}: ${p.error ?? 'failed'}`),
  ];
  return {
    apiCalls: calls.length,
    creditsConsumed: calls.reduce((sum, c) => sum + (c.creditsConsumed ?? 0), 0),
    creditsRemaining: balances.length ? Math.min(...balances) : null,
    wallMs,
    urlsDiscovered: map.urlCount,
    pagesOk: okPages.length,
    pagesTotal: pages.length,
    htmlChars,
    markdownChars,
    compressionRatio: htmlChars > 0 ? round4(markdownChars / htmlChars) : null,
    medianCompressionRatio: medianOf(okPages.flatMap((p) => (p.compressionRatio === null ? [] : [p.compressionRatio]))),
    partialFailure: failureReasons.length > 0,
    failureReasons,
  };
}

export interface ModelParts {
  domain: string;
  source: 'preset' | 'live';
  builtAt: string;
  cacheStatus: CacheStatus;
  gate: GateSummary;
  brand: BrandSummary;
  map: MapSummary;
  pages: PageSummary[];
  siteProbes: SiteProbes;
  wallMs: number;
  retiredCalls?: CallMeta[];
}

/** Derives tags, the AX report and totals from the raw parts, so builds and enrichment share one path. */
export function assembleModel(parts: ModelParts): FactoryModel {
  const pages = parts.pages.map((page) => ({ ...page, tags: tagPage({ ...page, tags: [] }) }));
  const retiredCalls = parts.retiredCalls ?? [];
  return {
    schema: 'webacan.factory.v2',
    domain: parts.domain,
    source: parts.source,
    builtAt: parts.builtAt,
    cacheStatus: parts.cacheStatus,
    gate: parts.gate,
    brand: parts.brand,
    map: parts.map,
    pages,
    siteProbes: parts.siteProbes,
    ax: computeAxReport(pages, parts.siteProbes),
    totals: summarizeTotals({
      map: parts.map,
      brand: parts.brand,
      pages,
      wallMs: parts.wallMs,
      retired: retiredCalls,
    }),
    retiredCalls,
  };
}

async function scrapePage(url: string, kind: 'home' | 'sample', run: Run): Promise<PageSummary> {
  const probing = run.probes.probePage(url, run.probeOptions).then((probe) => {
    run.emit({ type: 'page_probe', url, probe });
    return probe;
  });
  const [result, probe] = await Promise.all([run.api.callScrape(url), probing]);
  const draft: PageSummary = { ...summarizePage(result, url, kind), probe };
  const page: PageSummary = { ...draft, tags: tagPage(draft) };
  run.emit({ type: 'page_scrape', page });
  return page;
}

/**
 * Builds one factory. Credits per fresh domain: 1 map + 10 brand + 1 per scraped page (home + SAMPLE_PAGES).
 * Events are emitted as each step settles. The caller decides whether the build is accepted and emits `complete`.
 */
export async function buildFactory(
  domain: string,
  source: 'preset' | 'live',
  deps: BuildDeps = {}
): Promise<FactoryModel> {
  const started = performance.now();
  const run: Run = {
    api: { ...liveApi, ...deps.api },
    probes: { ...liveProbes, ...deps.probes },
    probeOptions: { lookup: deps.lookup },
    emit: (event) => deps.onEvent?.(event),
  };

  const gate = deps.gate ?? (await resolveGate(domain, deps.lookup));
  run.emit({ type: 'gate', gate });

  const siteProbing = run.probes.probeSite(domain, run.probeOptions).then((siteProbes) => {
    run.emit({ type: 'site_probes', siteProbes });
    return siteProbes;
  });
  const mapping = run.api.callMap(domain, MAP_LINKS).then((result) => {
    const mapped = summarizeMap(result);
    run.emit({ type: 'map', map: mapped.summary });
    return mapped;
  });
  const branding = run.api.callBrand(domain).then((result) => {
    const brand = summarizeBrand(result);
    run.emit({ type: 'brand', brand });
    return brand;
  });
  const homing = scrapePage(`https://${domain}/`, 'home', run);

  const mapped = await mapping;
  const samples = pickSamplePages(domain, mapped.urls, mapped.summary.sectors, SAMPLE_PAGES);
  const sampling = Promise.all(samples.map((url) => scrapePage(url, 'sample', run)));
  const [siteProbes, brand, home, sampled] = await Promise.all([siteProbing, branding, homing, sampling]);

  return assembleModel({
    domain,
    source,
    builtAt: new Date().toISOString(),
    cacheStatus: source === 'preset' ? 'PRESET' : 'MISS',
    gate,
    brand,
    map: mapped.summary,
    pages: [home, ...sampled],
    siteProbes,
    wallMs: Math.round(performance.now() - started),
  });
}

/**
 * Re-picks the sample pages of a stored model with the current sector rules. Makes one map call and
 * SAMPLE_PAGES scrapes. The brand record and home page are kept, so no brand credits are spent again.
 * Calls for the replaced map and samples move to `retiredCalls`, so the model's spend stays cumulative.
 */
export async function resampleModel(
  model: FactoryModel,
  deps: { api?: Partial<ContextApi>; probes?: Partial<ProbeApi>; lookup?: LookupFn } = {}
): Promise<FactoryModel> {
  const started = performance.now();
  const run: Run = {
    api: { ...liveApi, ...deps.api },
    probes: { ...liveProbes, ...deps.probes },
    probeOptions: { lookup: deps.lookup },
    emit: () => undefined,
  };

  const mapped = summarizeMap(await run.api.callMap(model.domain, MAP_LINKS));
  if (!mapped.summary.ok) throw new Error(`map failed: ${mapped.summary.error}`);
  const samples = pickSamplePages(model.domain, mapped.urls, mapped.summary.sectors, SAMPLE_PAGES);
  if (samples.length === 0) throw new Error(`no sample pages found for ${model.domain}`);

  const sampled = await Promise.all(samples.map((url) => scrapePage(url, 'sample', run)));
  const retiredCalls = [
    ...(model.retiredCalls ?? []),
    model.map.call,
    ...model.pages.filter((page) => page.kind === 'sample').map((page) => page.call),
  ];
  return assembleModel({
    domain: model.domain,
    source: model.source,
    builtAt: new Date().toISOString(),
    cacheStatus: model.cacheStatus,
    gate: model.gate,
    brand: model.brand,
    map: mapped.summary,
    pages: [...model.pages.filter((page) => page.kind === 'home'), ...sampled],
    siteProbes: model.siteProbes,
    wallMs: Math.round(performance.now() - started),
    retiredCalls,
  });
}

/** Re-runs the free probes on an existing model. Makes no Context.dev calls and spends no credits. */
export async function enrichModel(
  model: FactoryModel,
  deps: { probes?: Partial<ProbeApi>; lookup?: LookupFn } = {}
): Promise<FactoryModel> {
  const probes: ProbeApi = { ...liveProbes, ...deps.probes };
  const probeOptions: ProbeOptions = { lookup: deps.lookup };
  const [siteProbes, pages] = await Promise.all([
    probes.probeSite(model.domain, probeOptions),
    Promise.all(
      model.pages.map(async (page) => ({ ...page, probe: await probes.probePage(page.url, probeOptions) }))
    ),
  ]);
  return assembleModel({
    domain: model.domain,
    source: model.source,
    builtAt: model.builtAt,
    cacheStatus: model.cacheStatus,
    gate: model.gate,
    brand: model.brand,
    map: model.map,
    pages,
    siteProbes,
    wallMs: model.totals.wallMs,
    retiredCalls: model.retiredCalls,
  });
}
