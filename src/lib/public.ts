import type { FactoryModel, GalleryEntry, StreamEvent } from './types';

/** Replaces every creditsRemaining value with null, so the Context.dev balance never reaches a client. */
export function stripCreditsRemaining<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, field) => (key === 'creditsRemaining' ? null : field))) as T;
}

export function publicModel(model: FactoryModel): FactoryModel {
  return stripCreditsRemaining(model);
}

export function publicEvent(event: StreamEvent): StreamEvent {
  return stripCreditsRemaining(event);
}

export function toGalleryEntry(model: FactoryModel): GalleryEntry {
  return {
    domain: model.domain,
    source: model.source,
    grade: model.ax.grade,
    score: model.ax.score,
    medianRatio: model.totals.medianCompressionRatio,
    headline: model.ax.headline,
    accent: model.brand.accent,
    builtAt: model.builtAt,
    speaksMarkdown: model.pages.some((page) => page.probe?.markdownNegotiated === true),
    hasLlmsTxt: model.siteProbes.llmsTxt.ok === true,
    blocksRawCurl: model.pages.some((page) => page.probe?.rawBlocked === true),
  };
}

/** The event sequence a live build emits, rebuilt from a finished model so cache and preset hits stream the same way. */
export function replayEvents(model: FactoryModel): StreamEvent[] {
  const events: StreamEvent[] = [
    { type: 'gate', gate: model.gate },
    { type: 'site_probes', siteProbes: model.siteProbes },
    { type: 'map', map: model.map },
    { type: 'brand', brand: model.brand },
  ];
  for (const page of model.pages) {
    if (page.probe) events.push({ type: 'page_probe', url: page.url, probe: page.probe });
    events.push({ type: 'page_scrape', page });
  }
  events.push({ type: 'complete', model });
  return events;
}
