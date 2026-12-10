import presetFile from '../data/presets.json';
import { resolveGate } from './build-factory';
import { normalizeDomain, validatePublicDomain } from './domain';
import { liveBudgetProblem, RATE_MAX_LIVE_BUILDS, RATE_WINDOW_S, recordLiveSpend } from './limits';
import { toGalleryEntry } from './public';
import { HostError, type LookupFn } from './ssrf';
import type { Store } from './store';
import type { FactoryModel, GateSummary, PresetFile } from './types';

export const CACHE_ONLY_HEADER = 'x-webacan-cache-only';
export const CACHE_COMPLETE = 'public, s-maxage=86400, stale-while-revalidate=86400';
export const CACHE_PARTIAL = 'public, s-maxage=300';
export const NO_STORE = 'no-store';
export const LIVE_LIMIT_MESSAGE = 'This address has reached its live build limit for the hour. The presets still work.';
export const NOT_CACHED_MESSAGE = 'This domain is not cached yet. Build it live or pick a preset.';
export const NOTHING_CACHED_MESSAGE = 'Context.dev returned no usable data for this domain. Nothing was cached.';
export const BUILD_FAILED_MESSAGE = 'The live build failed. Try again in a minute, or pick a preset.';
export const STORE_DOWN_MESSAGE = 'The shared store is unavailable right now. The presets still work.';

export type RejectStatus = 400 | 404 | 422 | 429 | 503;

export type Admission =
  | { outcome: 'redirect'; domain: string }
  | { outcome: 'reject'; status: RejectStatus; message: string; retryAfter?: number }
  | { outcome: 'replay'; model: FactoryModel }
  | { outcome: 'build'; domain: string; gate: GateSummary };

export interface AdmitInput {
  rawDomain: string;
  clientIp: string;
  cacheOnly: boolean;
  store: Store;
  lookup?: LookupFn;
  presets?: PresetFile;
}

const shippedPresets = presetFile as PresetFile;

function reject(status: RejectStatus, message: string, retryAfter?: number): Admission {
  return { outcome: 'reject', status, message, retryAfter };
}

/**
 * Decides what one request may do, cheapest checks first: canonical form, presets, cache,
 * budget, DNS, then the per-address rate slot. Only a returned `build` can spend credits.
 */
export async function admit(input: AdmitInput): Promise<Admission> {
  const domain = normalizeDomain(input.rawDomain);
  const problem = validatePublicDomain(domain);
  if (problem) return reject(400, problem);
  if (input.rawDomain !== domain) return { outcome: 'redirect', domain };

  const presets = input.presets ?? shippedPresets;
  if (Object.prototype.hasOwnProperty.call(presets.models, domain)) {
    return { outcome: 'replay', model: presets.models[domain] };
  }

  const cached = await input.store.getCachedModel(domain);
  if (cached) return { outcome: 'replay', model: { ...cached, cacheStatus: 'HIT' } };
  if (input.cacheOnly) return reject(404, NOT_CACHED_MESSAGE);

  const budget = await liveBudgetProblem(input.store);
  if (budget) return reject(503, budget);

  let gate: GateSummary;
  try {
    gate = await resolveGate(domain, input.lookup);
  } catch (error) {
    if (error instanceof HostError) return reject(422, error.message);
    throw error;
  }

  const allowed = await input.store.takeRateSlot(input.clientIp, RATE_MAX_LIVE_BUILDS, RATE_WINDOW_S);
  if (!allowed) return reject(429, LIVE_LIMIT_MESSAGE, RATE_WINDOW_S);
  return { outcome: 'build', domain, gate };
}

/** Records spend, then caches and lists a build. Partial builds are returned but not kept. */
export async function settleLiveBuild(
  store: Store,
  model: FactoryModel
): Promise<{ usable: boolean; cacheControl: string }> {
  await recordLiveSpend(store, model.totals.creditsConsumed, model.totals.creditsRemaining);
  const usable = model.brand.ok || model.map.urlCount > 0 || model.totals.pagesOk > 0;
  if (!usable) return { usable, cacheControl: NO_STORE };
  if (model.totals.partialFailure) return { usable, cacheControl: CACHE_PARTIAL };
  await store.setCachedModel(model.domain, model);
  await store.addGalleryEntry(toGalleryEntry(model));
  return { usable, cacheControl: CACHE_COMPLETE };
}

export function clientIpFrom(headers: Headers): string {
  const first = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return first || headers.get('x-real-ip')?.trim() || 'unknown';
}
