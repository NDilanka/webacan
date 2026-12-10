export type CacheStatus = 'PRESET' | 'HIT' | 'MISS';

/** Metadata for one Context.dev call, taken from the real response. */
export interface CallMeta {
  endpoint: string;
  httpStatus: number | null;
  latencyMs: number;
  creditsConsumed: number | null;
  creditsRemaining: number | null;
  requestId: string | null;
  cacheStatus: string | null;
}

export interface SectorSummary {
  name: string;
  count: number;
  sample: { url: string; title: string | null };
}

export interface BrandColor {
  hex: string;
  name: string | null;
  source: string | null;
}

export interface BrandSummary {
  ok: boolean;
  error: string | null;
  title: string | null;
  slogan: string | null;
  description: string | null;
  accent: string | null;
  colors: BrandColor[];
  logoUrl: string | null;
  industries: string[];
  employeesRange: string | null;
  primaryLanguage: string | null;
  call: CallMeta;
}

export interface MapSummary {
  ok: boolean;
  error: string | null;
  urlCount: number;
  sectors: SectorSummary[];
  sample: Array<{ url: string; title: string | null }>;
  call: CallMeta;
}

export interface PageSummary {
  url: string;
  kind: 'home' | 'sample';
  ok: boolean;
  error: string | null;
  title: string | null;
  htmlChars: number;
  markdownChars: number;
  markdownTokensEst: number;
  compressionRatio: number | null;
  jsonLdBlocks: number;
  headingCount: number;
  call: CallMeta;
}

export interface GateSummary {
  ok: boolean;
  addresses: string[];
  error: string | null;
  latencyMs: number;
}

export interface FactoryTotals {
  apiCalls: number;
  creditsConsumed: number;
  creditsRemaining: number | null;
  wallMs: number;
  urlsDiscovered: number;
  pagesOk: number;
  pagesTotal: number;
  htmlChars: number;
  markdownChars: number;
  compressionRatio: number | null;
}

export interface FactoryModel {
  schema: 'webacan.factory.v1';
  domain: string;
  source: 'preset' | 'live';
  builtAt: string;
  cacheStatus: CacheStatus;
  gate: GateSummary;
  brand: BrandSummary;
  map: MapSummary;
  pages: PageSummary[];
  totals: FactoryTotals;
}

export interface PresetFile {
  generatedAt: string;
  order: string[];
  models: Record<string, FactoryModel>;
}
