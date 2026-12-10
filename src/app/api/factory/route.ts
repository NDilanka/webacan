import { NextResponse, type NextRequest } from 'next/server';
import { buildFactory } from '@/lib/build-factory';
import {
  admit,
  BUILD_FAILED_MESSAGE,
  CACHE_COMPLETE,
  CACHE_ONLY_HEADER,
  clientIpFrom,
  NOTHING_CACHED_MESSAGE,
  settleLiveBuild,
  STORE_DOWN_MESSAGE,
  type Admission,
} from '@/lib/gateway';
import { jsonError, canonicalRedirect } from '@/lib/http';
import { publicModel } from '@/lib/public';
import { getStore } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const store = getStore();
  let admission: Admission;
  try {
    admission = await admit({
      rawDomain: request.nextUrl.searchParams.get('domain') ?? '',
      clientIp: clientIpFrom(request.headers),
      cacheOnly: request.headers.get(CACHE_ONLY_HEADER) === '1',
      store,
    });
  } catch (error) {
    console.error('webacan store unavailable', error instanceof Error ? error.name : 'unknown');
    return jsonError(STORE_DOWN_MESSAGE, 503);
  }

  if (admission.outcome === 'redirect') return canonicalRedirect(request.url, admission.domain);
  if (admission.outcome === 'reject') return jsonError(admission.message, admission.status, admission.retryAfter);
  if (admission.outcome === 'replay') {
    return NextResponse.json(publicModel(admission.model), { headers: { 'Cache-Control': CACHE_COMPLETE } });
  }

  try {
    const model = await buildFactory(admission.domain, 'live', { gate: admission.gate });
    const settled = await settleLiveBuild(store, model);
    if (!settled.usable) return jsonError(NOTHING_CACHED_MESSAGE, 502);
    return NextResponse.json(publicModel(model), { headers: { 'Cache-Control': settled.cacheControl } });
  } catch (error) {
    console.error('webacan live build failed', admission.domain, error instanceof Error ? error.name : 'unknown');
    return jsonError(BUILD_FAILED_MESSAGE, 502);
  }
}
