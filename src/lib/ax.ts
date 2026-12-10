import { TIMEOUT_MESSAGE } from './contextdev';
import { PROBE_TIMEOUT_MESSAGE } from './probe';
import type { AxCheck, AxGrade, AxReport, PageSummary, PageTag, SiteProbes } from './types';

const TEXT_HEAVY_SHARE = 0.25;
const CONTENT_SHARE_FULL = 0.2;
const CONTENT_SHARE_PASS = 0.1;

export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  const median = sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2;
  return round4(median);
}

/** Text-heavy means more than a quarter of the HTML survives as Markdown, the same rule the UI uses. */
function textHeavy(page: PageSummary): boolean {
  const share = page.compressionRatio ?? (page.htmlChars > 0 ? page.markdownChars / page.htmlChars : null);
  return share !== null && share > TEXT_HEAVY_SHARE;
}

export function tagPage(page: PageSummary): PageTag[] {
  const tags: PageTag[] = [];
  if (page.error === TIMEOUT_MESSAGE || page.probe?.rawError === PROBE_TIMEOUT_MESSAGE) tags.push('timeout');
  if (page.probe?.rawBlocked) tags.push('raw-blocked');
  if (page.probe?.markdownNegotiated) tags.push('served-as-markdown');
  if (page.ok && textHeavy(page)) tags.push('text-heavy');
  return tags;
}

export function gradeFor(score: number): AxGrade {
  if (score >= 80) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  if (score >= 35) return 'D';
  return 'F';
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function ratio(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

function check(id: string, label: string, maxPoints: number, pass: boolean, earned: number, detail: string): AxCheck {
  return {
    id,
    label,
    pass,
    detail,
    points: Math.round(Math.min(maxPoints, Math.max(0, earned))),
    maxPoints,
  };
}

/** Deterministic grade from the sampled pages and the site probes. Same inputs always give the same report. */
export function computeAxReport(pages: PageSummary[], siteProbes: SiteProbes | null): AxReport {
  const total = pages.length;
  const accessible = pages.filter((p) => p.probe && p.probe.rawStatus === 200 && !p.probe.rawBlocked).length;
  const negotiated = pages.filter((p) => p.probe?.markdownNegotiated === true).length;
  const structured = pages.filter((p) => p.jsonLdBlocks > 0 || p.headingCount >= 3).length;
  const median = medianOf(pages.flatMap((p) => (p.ok && p.compressionRatio !== null ? [p.compressionRatio] : [])));
  const llms = siteProbes?.llmsTxt.ok === true;
  const links = siteProbes?.llmsTxt.linkCount ?? 0;

  const access = ratio(accessible, total);
  const negotiation = ratio(negotiated, total);
  const structure = ratio(structured, total);

  const checks: AxCheck[] = [
    check(
      'raw_access',
      'Answers plain fetches',
      30,
      access >= 0.5,
      access * 30,
      `${accessible} of ${total} sampled pages return real HTML to a plain GET.`
    ),
    check(
      'content_share',
      'Content share of HTML',
      25,
      median !== null && median >= CONTENT_SHARE_PASS,
      median === null ? 0 : Math.min(1, median / CONTENT_SHARE_FULL) * 25,
      median === null
        ? 'No page produced markdown to measure.'
        : `Markdown is ${pct(median)} of HTML size at the median page.`
    ),
    check(
      'markdown_negotiation',
      'Serves markdown on request',
      15,
      negotiation >= 0.5,
      negotiation * 15,
      `${negotiated} of ${total} sampled pages answer Accept: text/markdown.`
    ),
    check(
      'llms_txt',
      'Publishes /llms.txt',
      15,
      llms,
      llms ? 15 : 0,
      llms ? `/llms.txt lists ${links} links.` : '/llms.txt is missing or not plain text.'
    ),
    check(
      'structure',
      'Structured for machines',
      15,
      structure >= 0.5,
      structure * 15,
      `${structured} of ${total} sampled pages have JSON-LD or at least three headings.`
    ),
  ];
  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const headline = [
    `${accessible} of ${total} pages answer plain fetches`,
    median === null ? 'no markdown to measure' : `markdown is ${pct(median)} of HTML at the median`,
    `${negotiated} of ${total} serve markdown on request`,
    llms ? '/llms.txt is published' : 'no /llms.txt',
  ].join('; ');
  return { grade: gradeFor(score), score, sampleSize: total, headline: `${headline}.`, checks };
}
