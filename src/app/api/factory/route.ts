import { NextResponse, type NextRequest } from 'next/server';
import presetFile from '@/data/presets.json';
import { normalizeDomain, validatePublicDomain } from '@/lib/domain';
import { buildFactory } from '@/lib/build-factory';
import { HostError } from '@/lib/ssrf';
import {
  getCachedModel,
  liveBudgetProblem,
  recordLiveSpend,
  setCachedModel,
  takeLiveBuildSlot,
} from '@/lib/limits';
import type { FactoryModel, PresetFile } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PUBLIC_CACHE = 'public, s-maxage=3600, stale-while-revalidate=86400';
const NO_STORE = { 'Cache-Control': 'no-store' };
const presets = presetFile as PresetFile;

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  if (first) return first;
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function fail(message: string, status: number, headers: Record<string, string> = NO_STORE) {
  return NextResponse.json({ error: message }, { status, headers });
}

export async function GET(request: NextRequest) {
  const domain = normalizeDomain(request.nextUrl.searchParams.get('domain') ?? '');
  const problem = validatePublicDomain(domain);
  if (problem) return fail(problem, 400);

  if (Object.prototype.hasOwnProperty.call(presets.models, domain)) {
    return NextResponse.json(presets.models[domain], { headers: { 'Cache-Control': PUBLIC_CACHE } });
  }

  const cached = getCachedModel(domain);
  if (cached) {
    const hit: FactoryModel = { ...cached, cacheStatus: 'HIT' };
    return NextResponse.json(hit, { headers: { 'Cache-Control': PUBLIC_CACHE } });
  }

  const budget = liveBudgetProblem();
  if (budget) return fail(budget, 503);

  if (!takeLiveBuildSlot(clientIp(request))) {
    return fail('This address has reached its live build limit for the hour. The six presets still work.', 429, {
      ...NO_STORE,
      'Retry-After': '3600',
    });
  }

  let model: FactoryModel;
  try {
    model = await buildFactory(domain, 'live');
  } catch (error) {
    if (error instanceof HostError) return fail(error.message, 422);
    console.error('webacan live build failed', domain, error instanceof Error ? error.name : 'unknown');
    return fail('The live build failed. Try again in a minute, or pick a preset.', 502);
  }

  recordLiveSpend(model.totals.creditsConsumed, model.totals.creditsRemaining);

  const usable = model.brand.ok || model.map.urlCount > 0 || model.totals.pagesOk > 0;
  if (!usable) return fail('Context.dev returned no usable data for this domain. Nothing was cached.', 502);

  setCachedModel(domain, model);
  return NextResponse.json(model, { headers: { 'Cache-Control': PUBLIC_CACHE } });
}
