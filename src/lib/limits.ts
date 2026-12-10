const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX_LIVE_BUILDS = 8;
const MAX_TRACKED_IPS = 2000;
const CREDIT_CAP = Number(process.env.WEBACAN_CREDIT_CAP) || 25_000;
const CREDIT_RESERVE = 2_000;

import type { FactoryModel } from './types';

const cache = new Map<string, { model: FactoryModel; expiresAt: number }>();
const ipHits = new Map<string, number[]>();
let spentThisInstance = 0;
let remainingCredits: number | null = null;

export function getCachedModel(domain: string): FactoryModel | null {
  const entry = cache.get(domain);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(domain);
    return null;
  }
  return entry.model;
}

export function setCachedModel(domain: string, model: FactoryModel): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(domain, { model, expiresAt: Date.now() + CACHE_TTL_MS });
}

/** Sliding one-hour window of live builds per client IP. */
export function takeLiveBuildSlot(ip: string): boolean {
  const now = Date.now();
  if (ipHits.size > MAX_TRACKED_IPS) {
    for (const [key, stamps] of ipHits) {
      if (stamps.every((t) => now - t >= RATE_WINDOW_MS)) ipHits.delete(key);
    }
  }
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_LIVE_BUILDS) {
    ipHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return true;
}

/** Per-instance budget check. Serverless instances do not share memory, so this is an approximate cap. */
export function liveBudgetProblem(): string | null {
  if (process.env.WEBACAN_LIVE_ENABLED === 'false') {
    return 'Live builds are paused. Pick a pre-baked preset to explore.';
  }
  if (spentThisInstance >= CREDIT_CAP) {
    return 'The launch credit budget for this server is used up. The six presets still work.';
  }
  if (remainingCredits !== null && remainingCredits < CREDIT_RESERVE) {
    return 'The Context.dev credit balance is nearly empty. The six presets still work.';
  }
  return null;
}

export function recordLiveSpend(creditsConsumed: number, creditsRemaining: number | null): void {
  spentThisInstance += creditsConsumed;
  if (creditsRemaining !== null) remainingCredits = creditsRemaining;
}
