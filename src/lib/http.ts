import { NextResponse } from 'next/server';
import { CACHE_COMPLETE, NO_STORE } from './gateway';

export function jsonError(message: string, status: number, retryAfter?: number): NextResponse {
  const headers: Record<string, string> = { 'Cache-Control': NO_STORE };
  if (retryAfter !== undefined) headers['Retry-After'] = String(retryAfter);
  return NextResponse.json({ error: message }, { status, headers });
}

export function canonicalRedirect(requestUrl: string, domain: string): NextResponse {
  const url = new URL(requestUrl);
  url.searchParams.set('domain', domain);
  return NextResponse.redirect(url, { status: 308, headers: { 'Cache-Control': CACHE_COMPLETE } });
}
