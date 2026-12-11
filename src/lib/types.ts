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

/** Result of a plain server-side GET. Spends zero Context.dev credits. */
export interface PageProbe {
  rawStatus: number | null;
  rawBytes: number | null;
  rawVisibleChars: number | null;
  rawBlocked: boolean;
  rawLatencyMs: number;
  rawError: string | null;
  markdownNegotiated: boolean;
  markdownContentType: string | null;
  markdownNegotiatedBytes: number | null;
}

export type PageTag = 'text-heavy' | 'served-as-markdown' | 'raw-blocked' | 'timeout';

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
  probe?: PageProbe;
  tags: PageTag[];
}

export interface GateSummary {
  ok: boolean;
  addresses: string[];
  error: string | null;
  latencyMs: number;
}

export interface LlmsTxtProbe {
  ok: boolean;
  status: number | null;
  url: string;
  linkCount: number;
  chars: number;
}

export interface RobotsTxtProbe {
  ok: boolean;
  status: number | null;
  blocksAiBots: boolean;
}

export interface SiteProbes {
  llmsTxt: LlmsTxtProbe;
  robotsTxt: RobotsTxtProbe;
}

export interface AxCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
  points: number;
  maxPoints: number;
}

export type AxGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface AxReport {
  grade: AxGrade;
  score: number;
  sampleSize: number;
  headline: string;
  checks: AxCheck[];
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
  medianCompressionRatio: number | null;
  partialFailure: boolean;
  failureReasons: string[];
}

export interface FactoryModel {
  schema: 'webacan.factory.v2';
  domain: string;
  source: 'preset' | 'live';
  builtAt: string;
  cacheStatus: CacheStatus;
  gate: GateSummary;
  brand: BrandSummary;
  map: MapSummary;
  pages: PageSummary[];
  siteProbes: SiteProbes;
  ax: AxReport;
  totals: FactoryTotals;
  /** Calls for samples a re-sample replaced. They still count toward totals. Absent on models stored before re-sampling. */
  retiredCalls?: CallMeta[];
}

/** Events emitted while a build assembles, in the order they settle. */
export type StreamEvent =
  | { type: 'gate'; gate: GateSummary }
  | { type: 'site_probes'; siteProbes: SiteProbes }
  | { type: 'map'; map: MapSummary }
  | { type: 'brand'; brand: BrandSummary }
  | { type: 'page_probe'; url: string; probe: PageProbe }
  | { type: 'page_scrape'; page: PageSummary }
  | { type: 'complete'; model: FactoryModel }
  | { type: 'error'; message: string };

export interface PresetFile {
  generatedAt: string;
  order: string[];
  models: Record<string, FactoryModel>;
}

export interface GalleryEntry {
  domain: string;
  source: 'preset' | 'live';
  grade: AxGrade;
  score: number;
  medianRatio: number | null;
  headline: string;
  accent: string | null;
  builtAt: string;
  speaksMarkdown: boolean;
  hasLlmsTxt: boolean;
  blocksRawCurl: boolean;
}
