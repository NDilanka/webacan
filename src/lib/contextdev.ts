import type { CallMeta } from './types';

const API_BASE = 'https://api.context.dev/v1';
export const REQUEST_TIMEOUT_MS = 15_000;
export const TIMEOUT_MESSAGE = `Context.dev did not respond within ${REQUEST_TIMEOUT_MS / 1000} s.`;
const NETWORK_MESSAGE = 'Could not reach Context.dev.';

export type ApiResult =
  | { ok: true; json: any; call: CallMeta }
  | { ok: false; error: string; call: CallMeta };

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function emptyCall(endpoint: string): CallMeta {
  return {
    endpoint,
    httpStatus: null,
    latencyMs: 0,
    creditsConsumed: null,
    creditsRemaining: null,
    requestId: null,
    cacheStatus: null,
  };
}

async function request(
  endpoint: string,
  url: string,
  method: 'GET' | 'POST',
  body?: unknown
): Promise<ApiResult> {
  const apiKey = process.env.CONTEXT_DEV_API_KEY;
  if (!apiKey) {
    return { ok: false, error: 'Server is missing CONTEXT_DEV_API_KEY.', call: emptyCall(endpoint) };
  }
  const started = performance.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return {
      ok: false,
      error: timedOut ? TIMEOUT_MESSAGE : NETWORK_MESSAGE,
      call: { ...emptyCall(endpoint), latencyMs: Math.round(performance.now() - started) },
    };
  }
  const latencyMs = Math.round(performance.now() - started);
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const keyMeta = json?.key_metadata ?? {};
  const call: CallMeta = {
    endpoint,
    httpStatus: res.status,
    latencyMs,
    creditsConsumed: num(keyMeta.credits_consumed),
    creditsRemaining: num(keyMeta.credits_remaining),
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
    cacheStatus: typeof json?.cache_metadata?.status === 'string' ? json.cache_metadata.status : null,
  };
  if (!res.ok) {
    const message = json?.error?.message ?? json?.message ?? `HTTP ${res.status}`;
    return { ok: false, error: String(message).slice(0, 240), call };
  }
  return { ok: true, json, call };
}

export function callMap(domain: string, maxLinks: number): Promise<ApiResult> {
  const url = `${API_BASE}/web/urls?domain=${encodeURIComponent(domain)}&maxLinks=${maxLinks}`;
  return request('GET /v1/web/urls', url, 'GET');
}

export function callScrape(pageUrl: string): Promise<ApiResult> {
  return request('POST /v1/web/scrape', `${API_BASE}/web/scrape`, 'POST', {
    url: pageUrl,
    formats: { markdown: true, html: true },
  });
}

export function callBrand(domain: string): Promise<ApiResult> {
  return request('POST /v1/brand/retrieve', `${API_BASE}/brand/retrieve`, 'POST', {
    type: 'by_domain',
    domain,
  });
}
