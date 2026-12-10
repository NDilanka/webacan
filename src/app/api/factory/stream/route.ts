import { NextResponse, type NextRequest } from 'next/server';
import { buildFactory } from '@/lib/build-factory';
import {
  admit,
  BUILD_FAILED_MESSAGE,
  CACHE_ONLY_HEADER,
  clientIpFrom,
  NOTHING_CACHED_MESSAGE,
  settleLiveBuild,
  STORE_DOWN_MESSAGE,
  type Admission,
} from '@/lib/gateway';
import { canonicalRedirect, jsonError } from '@/lib/http';
import { publicEvent, replayEvents } from '@/lib/public';
import { encodeEvent, SSE_HEADERS } from '@/lib/sse';
import { getStore } from '@/lib/store';
import type { StreamEvent } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Send = (event: StreamEvent) => void;

/** Streams events as they are produced. A client that leaves does not stop the build, so spend and cache still settle. */
function eventStream(run: (send: Send) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send: Send = (event) => {
        try {
          controller.enqueue(encoder.encode(encodeEvent(publicEvent(event))));
        } catch {
          // The client has gone; the build continues.
        }
      };
      const close = () => {
        try {
          controller.close();
        } catch {
          // Already closed by the runtime.
        }
      };
      run(send).then(close, close);
    },
  });
  return new Response(body, { headers: SSE_HEADERS });
}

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
    const { model } = admission;
    return eventStream(async (send) => {
      for (const event of replayEvents(model)) send(event);
    });
  }

  const { domain, gate } = admission;
  return eventStream(async (send) => {
    try {
      const model = await buildFactory(domain, 'live', { gate, onEvent: send });
      const settled = await settleLiveBuild(store, model);
      send(settled.usable ? { type: 'complete', model } : { type: 'error', message: NOTHING_CACHED_MESSAGE });
    } catch (error) {
      console.error('webacan live build failed', domain, error instanceof Error ? error.name : 'unknown');
      send({ type: 'error', message: BUILD_FAILED_MESSAGE });
    }
  });
}
